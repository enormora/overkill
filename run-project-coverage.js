import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, matchesGlob, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './overkill.config.ts';
import { generateCoverageReports } from './source/run/coverage-reporting.ts';
import { readProcessEnvironment } from './source/run/node-host-readers.ts';

const projectRoot = await realpath(process.cwd());
const cli = join(projectRoot, 'node_modules', '.bin', 'overkill');
const { coverage } = config.profiles.microtests;
const environment = readProcessEnvironment(process);
const percentageFactor = 100;
const percentagePrecision = 2;

async function runTests(configPath, profile, argumentsList, childEnvironment) {
    const child = spawn(cli, [ 'run', '--config', configPath, '--profile', profile, ...argumentsList ], {
        env: childEnvironment,
        stdio: 'inherit'
    });
    const [ code, signal ] = await once(child, 'exit');
    if (code !== 0) {
        throw new Error(`Coverage collection for ${profile} failed (${signal ?? code}).`);
    }
}

async function microtestCoverageDirectory(workspace) {
    const directory = join(workspace, 'microtests', 'raw');
    const [ run, ...remaining ] = await readdir(directory);
    if (run === undefined || remaining.length > 0) {
        throw new Error('Expected one microtest coverage run.');
    }
    return join(directory, run);
}

function isProductionSource(entry) {
    const { url } = entry;
    if (!url.startsWith('file:')) {
        return false;
    }
    const path = relative(projectRoot, fileURLToPath(url)).split(sep).join('/');
    return coverage.sources.include.some(function isIncluded(pattern) {
        return matchesGlob(path, pattern);
    }) && coverage.sources.exclude.every(function isAllowed(pattern) {
        return !matchesGlob(path, pattern);
    });
}

async function collectRawCoverage(source, profile, destination) {
    const entries = await readdir(source);
    const files = entries.filter(function isCoverageFile(file) {
        return file.startsWith('coverage-') && file.endsWith('.json');
    });
    if (files.length === 0) {
        throw new Error(`Missing V8 coverage data for ${profile}.`);
    }
    for (const file of files) {
        const batch = JSON.parse(await readFile(join(source, file), 'utf8'));
        const result = batch.result.filter(isProductionSource);
        await writeFile(join(destination, file), JSON.stringify({ ...batch, result }));
    }
}

async function checkCoverage(rawDataDirectory) {
    const report = await generateCoverageReports({
        coverageDirectory: join(projectRoot, coverage.outputDir),
        outputs: coverage.outputs,
        projectRoot,
        rawDataDirectory,
        sourceScope: { ...coverage.sources, excludedFiles: new Set() }
    });
    for (const [ metric, threshold ] of Object.entries(coverage.thresholds)) {
        const { covered, total } = report.summary[metric];
        const percentage = total === 0 ? percentageFactor : covered / total * percentageFactor;
        process.stdout.write(
            `Coverage ${metric}: ${percentage.toFixed(percentagePrecision)}% (minimum ${threshold}%)\n`
        );
        if (percentage < threshold) {
            process.exitCode = 1;
        }
    }
}

await mkdir(join(projectRoot, 'target'), { recursive: true });
const workspace = await mkdtemp(join(projectRoot, 'target', 'project-coverage-'));
try {
    const configPath = join(workspace, 'overkill.config.mjs');
    const rawDataDirectory = join(workspace, 'raw');
    await mkdir(rawDataDirectory);
    await writeFile(
        configPath,
        `
import { config as base } from '../../overkill.config.ts';
const microtests = base.profiles.microtests;
const runtime = base.profiles.runtime;
const coverage = { outputs: [], thresholds: {} };
export const config = {
    ...base,
    profiles: {
        microtests: {
            ...microtests,
            coverage: { ...coverage, outputDir: ${JSON.stringify(join(workspace, 'microtests'))} }
        },
        runtime: {
            ...runtime,
            execution: { ...microtests.execution, processModel: 'supervised-process' },
            files: { include: [
                'source/integration-tests/runtime/packages/type-test/**/*.test.ts',
                'source/integration-tests/runtime/run/worker-compile-cache.test.ts',
                'source/integration-tests/runtime/run/worker-pool-run.test.ts'
            ] }
        }
    }
};
`
    );
    await runTests(configPath, 'microtests', [ '--coverage' ], environment);
    await collectRawCoverage(await microtestCoverageDirectory(workspace), 'microtests', rawDataDirectory);
    const integrationCoverage = join(workspace, 'runtime');
    await mkdir(integrationCoverage);
    await runTests(configPath, 'runtime', [], {
        ...environment,
        NODE_DISABLE_COMPILE_CACHE: '1',
        NODE_V8_COVERAGE: integrationCoverage
    });
    await collectRawCoverage(integrationCoverage, 'runtime', rawDataDirectory);
    await checkCoverage(rawDataDirectory);
} finally {
    await rm(workspace, { recursive: true, force: true });
}
