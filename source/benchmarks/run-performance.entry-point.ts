import { execFile, type ExecFileOptions } from 'node:child_process';
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod/v4';
import { writeBenchmarkTemplate, writeConsumer, writeStartupConsumer } from './consumer-fixture.ts';
import {
    mutationWorkloadId,
    captureReference,
    readReference,
    verifyPerformance,
    verifyTstycheComparison
} from './performance-evidence.ts';
import { performanceCases, startupCases } from './performance-cases.ts';
import { preparePerformancePackages } from './performance-packages.ts';

const argumentOffset = 2;
const eslintRuleBenchmark = new URL('../integration-tests/lint/published-author-names.bench.test.ts', import.meta.url);
const runnerBenchmarkDirectory = new URL('../integration-tests/runtime/fixtures/', import.meta.url);
const runnerBenchmarks = [
    { file: 'runner-planning.bench.test.ts', workload: 'integration plan' },
    { file: 'runner-coverage-reporting.bench.test.ts', workload: 'scoped sources' }
];

const mutationBenchmarks = [ 'mutation-cost', 'mutation-startup' ].map(function mutationBenchmark(file) {
    const url = new URL(`mutation-evidence/${file}.bench.test.ts`, runnerBenchmarkDirectory);
    return url.href;
});
const sampleLimits = z.object({ minimumSamples: z.number(), maximumSamples: z.number() });
const benchmarkWorkload = z.object({ name: z.string() });
const benchmarkExecution = z.object({
    definition: z.object({ policy: sampleLimits }),
    workloads: z.array(benchmarkWorkload)
});
const benchmarkDeclaration = z.object({ title: z.string(), execution: benchmarkExecution });
const singleBenchmark = benchmarkDeclaration.transform(function asArray(benchmark) {
    return [ benchmark ];
});
const benchmarkSuite = z.object({ children: z.array(benchmarkDeclaration) }).transform(function children(suite) {
    return suite.children;
});
const importedBenchmark = z.object({ testNode: z.union([ benchmarkSuite, singleBenchmark ]) });

async function mutationInventory(files: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const modules = await Promise.all(files.map(async function importBenchmark(url) {
        return importedBenchmark.parse(await import(url)).testNode;
    }));
    return new Map(
        modules.flat().flatMap(function caseWorkloads(benchmark) {
            const { minimumSamples, maximumSamples } = benchmark.execution.definition.policy;
            if (minimumSamples !== maximumSamples) {
                throw new Error(`Expected fixed sampling for ${benchmark.title}.`);
            }
            return benchmark.execution.workloads.map(function workload(work) {
                return [ mutationWorkloadId(benchmark.title, work.name), minimumSamples ] as const;
            });
        })
    );
}

async function commandOutput(executable: string, args: readonly string[], options: ExecFileOptions): Promise<string> {
    return await new Promise(function collectOutput(resolve, reject) {
        execFile(
            executable,
            Array.from(args),
            { ...options, encoding: 'utf8' },
            function completed(error, stdout, stderr) {
                if (error === null) {
                    resolve(stdout);
                } else {
                    reject(new Error(`${executable} failed.\n${stdout}\n${stderr}`, { cause: error }));
                }
            }
        );
    });
}

const modeSchema = z.enum([ 'run', 'capture', 'compare', 'tstyche', 'profile' ]);
const [ rawMode, outputPath, selection = 'all', referenceOrComparator = '', compiler = 'cc' ] = process.argv.slice(
    argumentOffset
);
const mode = modeSchema.parse(rawMode);
const needsReference = mode === 'capture' || mode === 'compare';
const paired = mode === 'tstyche';
if (outputPath === undefined || referenceOrComparator === '' && (needsReference || paired)) {
    throw new Error([
        'Usage: run-performance.entry-point.ts <run|capture|compare|tstyche|profile> <output directory>',
        '[all|startup|eslint|runner|recursive-types|case-id] [reference file or TSTyche package directory] [compiler]'
    ]
        .join(' '));
}
if (process.platform !== 'linux' && process.platform !== 'darwin') {
    throw new Error('Performance measurement supports Linux and Darwin.');
}
const output = resolvePath(outputPath);
const recursiveOnly = paired || mode === 'profile';
const selectedCases = performanceCases
    .filter(function (spec) {
        const recursive = spec.workload.startsWith('recursive-find');
        return (!recursiveOnly || recursive) &&
            (selection === 'all' || selection === spec.id || selection === 'recursive-types' && recursive);
    })
    .map(function describeTerminal(spec) {
        return { ...spec, terminal: spec.workload.endsWith('-pty') };
    });
const startupIds = startupCases.filter(function (id) {
    return !recursiveOnly && [ 'all', 'startup', id ].includes(selection);
});
const caseIds = [
    ...startupIds,
    ...selectedCases.map(function (spec) {
        return spec.id;
    })
];
const eslintCases = !recursiveOnly && [ 'all', 'eslint' ].includes(selection)
    ? [ 'canonical names', 'macro factory' ]
    : [];
const mutationFiles = !recursiveOnly && selection === 'all' ? mutationBenchmarks : [];
const mutationCases = await mutationInventory(mutationFiles);
const runnerCases = !recursiveOnly && [ 'all', 'runner' ].includes(selection) ? runnerBenchmarks : [];
const diagnosticWorkloads = [
    ...eslintCases,
    ...runnerCases.map(function workloadName(benchmark) {
        return benchmark.workload;
    })
];
if (caseIds.length === 0 && diagnosticWorkloads.length === 0) {
    throw new Error(`Unknown performance selection: ${selection}`);
}

const fixedCases = new Map<string, number | null>(diagnosticWorkloads.map(function diagnosticId(id) {
    return [ id, null ] as const;
}));
for (const [ id, count ] of mutationCases) {
    fixedCases.set(id, count);
}

const baselinePath = needsReference ? referenceOrComparator : '';
const baseline = mode === 'compare'
    ? readReference(JSON.parse(await readFile(baselinePath, 'utf8')))
    : {};
if (
    mode === 'compare' && caseIds.some(function (id) {
        return !Object.hasOwn(baseline, id);
    })
) {
    throw new Error('The reference does not cover the selected workload inventory.');
}

const tstychePackage = paired ? await realpath(referenceOrComparator) : null;
if (tstychePackage !== null) {
    await access(join(tstychePackage, 'dist', 'bin.js'));
}

const regularSamples = 20;
const captureSamples = 3;
const samples = mode === 'capture' ? captureSamples : regularSamples;
await mkdir(dirname(output), { recursive: true });
await mkdir(output);
const workspace = await realpath(output);
const launcher = join(workspace, 'command-usage');
const environment = { PATH: [ dirname(process.execPath), '/usr/bin', '/bin' ].join(':'), LANG: 'C', TZ: 'UTC' };
const needsNativeLauncher = selectedCases.some(function usesNativeLauncher(spec) {
    return !spec.terminal;
});
if (needsNativeLauncher) {
    const nativeSource = fileURLToPath(new URL('./command-usage.c', import.meta.url));
    await commandOutput(compiler, [
        '-std=c11',
        '-Wall',
        '-pedantic-errors',
        '-O2',
        nativeSource,
        '-o',
        launcher
    ], {});
}
const needsCompiler = selectedCases.some(function usesCompiler(spec) {
    return spec.family === 'type-test';
});
const { cli, rootImport } = caseIds.length === 0
    ? { cli: fileURLToPath(new URL('../packages/test/overkill.entry-point.ts', import.meta.url)), rootImport: '' }
    : await preparePerformancePackages(workspace, needsCompiler, tstychePackage);
const startupDirectory = join(workspace, 'startup');
if (startupIds.length > 0) {
    await writeStartupConsumer(startupDirectory);
}
const cases = await Promise.all(selectedCases.map(async function (spec) {
    const directory = join(workspace, spec.id);
    await writeConsumer(directory, spec, paired);
    if (spec.workload === 'straggler') {
        await commandOutput(process.execPath, [ join(directory, 'consumer-driver.mjs') ], {
            cwd: directory,
            env: { ...environment, OVERKILL_PERFORMANCE_PRIME: 'yes' }
        });
    }
    return { ...spec, directory };
}));
if (mode === 'profile') {
    await writeBenchmarkTemplate(workspace, 'profile-recursive-types.mjs');
    for (const spec of cases) {
        for (const kind of [ 'cpu', 'heap' ]) {
            const profilePath = join(workspace, `${spec.id}.${kind}profile`);
            const temp = join(spec.directory, `profile-${kind}-cache`);
            await mkdir(temp);
            try {
                await commandOutput(process.execPath, [
                    cli,
                    'run',
                    '--config',
                    'consumer-config.mjs',
                    '--profile',
                    'measured'
                ], {
                    cwd: spec.directory,
                    timeout: 20_000,
                    env: {
                        ...environment,
                        TMPDIR: temp,
                        NODE_OPTIONS: `--import=${JSON.stringify(join(workspace, 'profile-recursive-types.mjs'))}`,
                        OVERKILL_TYPE_PROFILE: kind,
                        OVERKILL_TYPE_PROFILE_PATH: profilePath
                    }
                });
            } catch {
                process.stderr.write(
                    `${spec.id}/${kind} did not complete successfully. Checking the captured profile.\n`
                );
            }
            const profile = JSON.parse(await readFile(profilePath, 'utf8')) as unknown;
            z.object(kind === 'cpu' ? { nodes: z.array(z.unknown()).min(1) } : { head: z.object({}) }).parse(profile);
        }
    }
    process.stdout.write(`Profiles: ${workspace}\n`);
} else {
    const jsonIndent = 4;
    await writeFile(
        join(workspace, 'measurement.json'),
        JSON.stringify({
            mode,
            samples,
            cases,
            baseline,
            launcher,
            environment,
            cli,
            startupIds,
            eslintBenchmark: eslintCases.length > 0 ? eslintRuleBenchmark.href : null,
            runnerBenchmarks: [
                ...mutationFiles,
                ...runnerCases.map(function runnerBenchmarkUrl(benchmark) {
                    const url = new URL(benchmark.file, runnerBenchmarkDirectory);
                    return url.href;
                })
            ],
            startup: { directory: startupDirectory, rootImport }
        })
    );
    if (paired) {
        await writeBenchmarkTemplate(workspace, 'paired-type-commands.mjs');
    }
    for (const script of [ 'performance-suite.mjs', 'performance-config.mjs' ]) {
        await writeBenchmarkTemplate(workspace, script);
    }

    await commandOutput(process.execPath, [
        cli,
        'bench',
        'run',
        '--config',
        'performance-config.mjs',
        '--profile',
        'performance',
        '--seed',
        '42',
        '--order',
        'lexical'
    ], { cwd: workspace, env: environment });

    const result: unknown = JSON.parse(await readFile(join(workspace, 'measurements.json'), 'utf8'));
    if (mode === 'compare') {
        verifyPerformance(result, { caseIds, samples, fixedCases });
    } else if (paired) {
        verifyTstycheComparison(result, { caseIds, samples, fixedCases });
    } else {
        const captured = captureReference(result, { caseIds, samples, fixedCases });
        const destination = mode === 'capture' ? baselinePath : join(workspace, 'reference.json');
        await writeFile(destination, `${JSON.stringify(captured, null, jsonIndent)}\n`, { flag: 'wx' });
    }
    process.stdout.write(
        `Verified ${caseIds.length + fixedCases.size} performance workloads (${mode}). Report: ${
            join(workspace, 'report.html')
        }\n`
    );
}
