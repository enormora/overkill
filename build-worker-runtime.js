import { isUtf8 } from 'node:buffer';
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { rspack as createBundler, SwcJsMinimizerRspackPlugin } from '@rspack/core';
import { packageMetadata } from './source/package-version.ts';
import { workerRuntimeModuleContexts } from './source/run/worker-runtime-module-contexts.ts';
import { rewriteWorkerModule } from './build-worker-runtime-module.js';
import { buildRuntimeBytecode } from './build-runtime-bytecode.js';

const outputFolderArgument = 2;
const runtimeArgument = 3;
const buildFolder = resolve(process.argv[outputFolderArgument] ?? 'target/package-build');
const runtimeName = process.argv[runtimeArgument] ?? 'worker';
const dependencyExportNames = new Map([
    [ 'worker', 'loadWorkerRuntimeDependencies' ],
    [ 'worker-host', 'loadWorkerHostRuntimeDependencies' ],
    [ 'supervisor', 'loadSupervisorRuntimeDependencies' ],
    [ 'command-line', 'loadCommandLineRuntimeDependencies' ]
]);
const dependencyExportName = dependencyExportNames.get(runtimeName);
if (dependencyExportName === undefined) {
    throw new Error(`Unknown runtime for packaging: ${runtimeName}`);
}
const supervisor = runtimeName === 'supervisor';
const commandLine = runtimeName === 'command-line';
const workerHost = runtimeName === 'worker-host';
const worker = runtimeName === 'worker';
const archiveName = `${runtimeName}-runtime-assets.txt`;
const licensesName = `${runtimeName}-runtime-licenses.txt`;
const sourceRoot = join(buildFolder, 'source');
const runtimeRoot = join(sourceRoot, `run/${runtimeName}-runtime-assets`);
const temporary = await mkdtemp(join(buildFolder, `.${runtimeName}-runtime-`));
const entry = join(buildFolder, `${runtimeName}-runtime-entry.mjs`);
const loader = join(buildFolder, `${runtimeName}-runtime-loader.mjs`);
const dependencies = join(sourceRoot, 'run', `${runtimeName}-runtime-dependencies.js`);
const runtimeLibraries = [
    'zod',
    'diff',
    '@enormora/clock',
    'ts-pattern',
    'p-limit',
    'pure-rand',
    '@schema-hub/zod-error-formatter'
];
const externalPackages = new Set();
const contexts = new Set(workerRuntimeModuleContexts.map(function contextSpecifier(context) {
    return `./${context.name}`;
}));
const externalAssets = new Map([
    [ './native-import.cjs', './native-import.cjs' ],
    [ './packaged-worker-runtime.js', '../packaged-worker-runtime.js' ],
    [ './packaged-worker-host-runtime.js', '../packaged-worker-host-runtime.js' ],
    [ './packaged-supervisor-runtime.js', '../packaged-supervisor-runtime.js' ],
    [ './packaged-command-line-runtime.js', '../packaged-command-line-runtime.js' ]
]);
const supervisorFacades = [
    [ 'authoring', 'test', 'test/test' ],
    [ 'property', 'property', 'test/property' ],
    [ 'engine', 'engine', 'engine/engine' ]
];
const workerFacades = [
    [ 'authoring', 'test', 'test/test' ],
    [ 'resources', 'resources', 'test/resources' ]
];

function libraryModule(name) {
    try {
        return import.meta.resolve(`${name}/package.json`);
    } catch {
        return import.meta.resolve(name);
    }
}

async function locateLibrary(name) {
    const metadata = await packageMetadata(libraryModule(name));
    if (metadata === null || metadata.name !== name) {
        throw new Error(`Cannot find package metadata for ${name}.`);
    }
    return metadata.directory;
}

const queueLibrary = await locateLibrary('p-limit');
const queueMetadata = JSON.parse(await readFile(join(queueLibrary, 'package.json'), 'utf8'));
const bundledPackages = new Set([ ...runtimeLibraries, ...Object.keys(queueMetadata.dependencies) ]);

function packageName(specifier) {
    const [ scope, name ] = specifier.split('/');
    return scope.startsWith('@') ? `${scope}/${name}` : scope;
}

function isBundledRequest(request) {
    return !request || request.startsWith('.') || isAbsolute(request) || request.startsWith('node:') ||
        bundledPackages.has(packageName(request));
}

function externalModule(module, complete) {
    const { request } = module;
    const format = 'commonjs';
    const external = externalAssets.get(request);
    if (contexts.has(request)) {
        complete(null, request, format);
    } else if (external !== undefined) {
        complete(null, external, format);
    } else if (isBundledRequest(request)) {
        complete();
    } else {
        externalPackages.add(request);
        complete(null, request, format);
    }
}

async function emitFacades(runtime) {
    const sdkEntries = supervisor ? supervisorFacades : workerFacades;
    for (const [ namespace, name, source ] of sdkEntries) {
        const originalUrl = pathToFileURL(join(sourceRoot, 'packages', `${source}.entry-point.js`));
        const original = await import(originalUrl.href);
        const exports = Object.keys(runtime[namespace]);
        if (exports.join('\n') !== Object.keys(original).join('\n')) {
            throw new Error(`Worker runtime exports for ${name} differ from the SDK.`);
        }
        const names = exports.join(', ');
        const module =
            `import { ${namespace} as sdk } from './${runtimeName}.mjs';\nexport const { ${names} } = sdk;\n`;
        await writeFile(join(temporary, `${runtimeName}-${name}.mjs`), module);
    }
}

function byName(left, right) {
    return left.localeCompare(right);
}

async function emitArchive() {
    const outputs = await readdir(temporary);
    const files = outputs
        .filter(function isModule(name) {
            return /\.(?:mjs|cjs|blob|json)$/u.test(name);
        })
        .toSorted(byName);
    const chunks = await Promise.all(files.map(function readChunk(name) {
        return readFile(join(temporary, name));
    }));
    const entries = files.map(function indexChunk(name, index) {
        return [ name, chunks[index].byteLength ];
    });
    const index = Buffer.from(`${JSON.stringify(entries)}\n`);
    const archive = Buffer.concat([ index, ...chunks ]);
    if (!isUtf8(archive)) {
        throw new TypeError('Packaged runtime assets must be UTF-8.');
    }
    await writeFile(join(temporary, archiveName), archive);
}

async function emitExternalDependencies() {
    const imports = Array.from(externalPackages).toSorted(byName).map(function importPackage(name) {
        return `import(${JSON.stringify(name)})`;
    });
    const loads = imports.join(', ');
    await writeFile(
        dependencies,
        `export const ${dependencyExportName} = () => Promise.all([${loads}]);\n`
    );
}

async function readAttribution(library) {
    const folder = await locateLibrary(library);
    const files = await readdir(folder);
    const names = files
        .filter(function isAttribution(name) {
            return /^(?:LICENSE|NOTICE)(?:[.-].*)?$/iu.test(name);
        })
        .toSorted(byName);
    return await Promise.all(names.map(async function readLicense(name) {
        const attribution = await readFile(join(folder, name), 'utf8');
        return `${library}/${name}\n${attribution}`;
    }));
}

async function emitLicenses() {
    const licenses = await Promise.all(Array.from(bundledPackages).toSorted(byName).map(readAttribution));
    await writeFile(join(temporary, licensesName), licenses.flat().join('\n\n'));
}

async function compileRuntime(compiler) {
    try {
        return await promisify(compiler.run.bind(compiler))();
    } finally {
        await promisify(compiler.close.bind(compiler))();
    }
}

function buildEntrySource() {
    if (workerHost) {
        return "export { runWorkerPoolHost } from './source/run/worker-pool-host.js';\n";
    }
    if (commandLine) {
        return `import { createNodeCommandLineRunner } from './source/packages/run/command-line.entry-point.js';
export async function createCliRunner() {
    const { defaultEngine } = await import(/* webpackMode: "eager" */ './source/engine/standard-engine.js');
    return createNodeCommandLineRunner({ defaultEngine });
}
`;
    }
    return supervisor
        ? `export { runNodeSupervisedChild } from './source/run/supervised-child.entry-point.js';
export * as authoring from './source/packages/test/test.entry-point.js';
export * as property from './source/packages/test/property.entry-point.js';
export * as engine from './source/packages/engine/engine.entry-point.js';
`
        : `import { runTask } from './source/run/worker-pool-worker.js';
import { defaultEngine } from './source/engine/standard-engine.js';
import { builtinTestFamily } from './source/engine/builtin-test-families.js';
import { loadRuntimeCaseExecution } from './source/engine/family-execution.js';
export * as authoring from './source/packages/test/test.entry-point.js';
export * as resources from './source/packages/test/resources.entry-point.js';
export async function workerStartup() {
    await loadRuntimeCaseExecution();
    return runTask;
}

export async function warmWorkerExecution() {
    const testCase = defaultEngine.createTestCase({
        title: 'runtime initialization',
        annotations: {},
        controls: {},
        definitionLocations: [ { kind: 'unknown' } ],
        body(scope) {
            scope.assert.true(true);
            return scope.assert.collect();
        }
    });
    const root = defaultEngine.createRoot({
        title: 'runtime initialization',
        children: [ testCase ],
        annotations: {},
        controls: {}
    });
    const testPlan = defaultEngine.createTestPlan(root);
    const { signal } = new AbortController();
    const prepared = await defaultEngine.prepareFamily({
        testPlan,
        testFamily: builtinTestFamily('integration'),
        settings: null,
        projectRoot: process.cwd(),
        signal
    });
    try {
        const workIds = testPlan.cases.map(entry => entry.workId);
        const collected = await prepared.collect({ workIds, signal });
        const result = await defaultEngine.execute(collected, {
            signal,
            debug: { mode: 'off' },
            retryPolicy: null,
            reporters: [],
            execution: { mode: 'serial-in-process' },
            runFacts: {},
            startedAt: new Date(0).toISOString()
        });
        if (result.status !== 'passed' || result.perTest.length !== 1) {
            throw new Error('Runtime initialization workload failed.');
        }
    } finally {
        await prepared[Symbol.asyncDispose]();
    }
}
`;
}

async function writeBuildInputs() {
    const module = new URL('./build-worker-runtime-module.js', import.meta.url);
    const compile = rewriteWorkerModule.name;
    const adapter = `import { ${compile} } from ${JSON.stringify(module.href)};
export default function load(source) {
    return ${compile}(source, this.resourcePath, this.getOptions(), this.emitFile.bind(this));
}
`;
    await Promise.all([ writeFile(entry, buildEntrySource()), writeFile(loader, adapter) ]);
}

function createRuntimeCompiler() {
    return createBundler({
        context: buildFolder,
        entry,
        mode: 'production',
        devtool: false,
        target: [ 'node', 'es2025' ],
        experiments: { outputModule: false },
        output: {
            path: temporary,
            filename: `${runtimeName}.cjs`,
            chunkFilename: '[id].cjs',
            library: { type: 'commonjs2' },
            chunkFormat: 'commonjs',
            chunkLoading: 'require',
            module: false
        },
        node: { __filename: false, __dirname: false },
        externals: [ externalModule ],
        module: {
            parser: { javascript: { importMeta: false, url: false } },
            rules: [ {
                test: /\.js$/u,
                include: sourceRoot,
                use: [ { loader, options: { sourceRoot, runtimePath: runtimeRoot, commonJs: true } } ]
            } ]
        },
        plugins: commandLine ? [ new createBundler.optimize.LimitChunkCountPlugin({ maxChunks: 1 }) ] : [],
        optimization: {
            runtimeChunk: false,
            minimize: true,
            splitChunks: false,
            concatenateModules: !commandLine,
            minimizer: [
                new SwcJsMinimizerRspackPlugin({
                    extractComments: false,
                    minimizerOptions: {
                        // eslint-disable-next-line @cspell/spellchecker -- These are SWC option names.
                        compress: { defaults: true, keep_classnames: true, keep_fnames: true, keep_fargs: true },
                        // eslint-disable-next-line @cspell/spellchecker -- This is an SWC option name.
                        mangle: { keep_classnames: true, keep_fnames: true },
                        format: { comments: false }
                    }
                })
            ]
        },
        performance: { hints: false }
    });
}

async function publishWorkerRuntime() {
    await emitLicenses();
    await emitExternalDependencies();
    await emitArchive();
    await rename(join(temporary, licensesName), join(buildFolder, licensesName));
    await rename(join(temporary, archiveName), join(buildFolder, archiveName));
}

async function emitRuntimeFacades(runtime) {
    if (worker || supervisor) {
        await emitFacades(runtime);
    }
    if (worker) {
        const source = `import { readPackagedWorkerExports } from '../packaged-worker-runtime.js';
export const { authoring, resources } = readPackagedWorkerExports();
`;
        await writeFile(join(temporary, 'worker.mjs'), source);
    }
    if (supervisor) {
        const source = `import { readPackagedSupervisorExports } from '../packaged-supervisor-runtime.js';
export const { authoring, property, engine } = readPackagedSupervisorExports();
`;
        await writeFile(join(temporary, 'supervisor.mjs'), source);
    }
}

async function buildRuntime() {
    await writeBuildInputs();
    const stats = await compileRuntime(createRuntimeCompiler());
    if (stats.hasErrors() || stats.hasWarnings()) {
        throw new Error(stats.toString({ all: false, errors: true, warnings: true }));
    }
    const runtime = await buildRuntimeBytecode(temporary, runtimeName);
    await emitRuntimeFacades(runtime);
    await publishWorkerRuntime();
}

try {
    await buildRuntime();
} finally {
    await rm(temporary, { recursive: true, force: true });
}
