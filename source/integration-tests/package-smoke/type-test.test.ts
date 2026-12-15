import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';

import { suite, type TestScope } from '@overkill-dev/test';
import { sealConsumerDependencies } from './support/consumer-resolution-boundary.ts';
import { consumerEnvironment } from './support/consumer-environment.ts';
import { packageConsumer } from './support/package-consumer.ts';
import { serializedTypeTestRequest, writeParityProject } from './support/type-test-parity.ts';
import { checkFileTitleFiltering } from './support/type-test-filter-project.ts';

const engineCaseSource = `import * as engine from '@overkill-dev/engine';
import { family, types } from '@overkill-dev/type-test';
const metadata = { annotations: {}, controls: {}, definitionLocations: [{kind:'unknown'}] } as const;
export const testNode = engine.createTestCase({...metadata, title:'native', body(scope) {
    throwIfExecuted();
    scope.assert(types.of<string>().equal<string>());
    return scope.assert.collect();
}});
function throwIfExecuted():void { throw new Error('Static bodies must not execute.'); }`;
const consumerSource = `${engineCaseSource}
const root=engine.createRoot({...metadata,title:'root',children:[testNode]});
const signal = new AbortController().signal;
await using prepared=await engine.prepareFamily({testPlan:engine.createTestPlan(root),testFamily:family,
    settings:{projectConfigPath:'./tsconfig.json',
        compiler:{kind:'package',specifier:'typescript-beta',version:'7.1.0-beta'}},
    projectRoot:PROJECT_ROOT,signal});
const collected=await prepared.collect({workIds:prepared.testPlan.cases.map(entry=>entry.workId),signal});
const result=await engine.execute(collected,{signal,debug:{mode:'off'},retryPolicy:null,reporters:[],
    execution:{mode:'serial-in-process'},runFacts:{},startedAt:new Date().toISOString()});
if(result.status!=='passed'||result.summary.passed!==1) {
    throw new Error(JSON.stringify({summary:result.summary,errors:result.runnerErrors}));
}

if(result.perTest[0]!.workId.familyVariant?.family !== '@overkill-dev/type-test') {
    throw new Error('Missing compiler identity.');
}

console.log('native check passed');`;

type ScriptOutput = { readonly code: number; readonly stdout: string; readonly stderr: string; };
async function runTypeTestProcess(
    directory: string,
    argumentList: readonly string[],
    nodeOptions: readonly string[]
): Promise<ScriptOutput> {
    const environment = consumerEnvironment(directory);
    return await new Promise(function execute(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', ...Array.from(argumentList) ],
            {
                cwd: directory,
                timeout: 120_000,
                env: {
                    ...environment,
                    NODE_OPTIONS: [ environment.NODE_OPTIONS ?? '', ...nodeOptions ].join(' '),
                    TS_API_TIMING_DIR: join(directory, 'compiler-timings')
                }
            },
            function completed(error, stdout, stderr) {
                if (error === null) {
                    resolve({ code: 0, stdout, stderr });
                } else if (typeof error.code === 'number') {
                    resolve({ code: error.code, stdout, stderr });
                } else {
                    reject(
                        new Error(`Cannot start packaged type-test consumer: ${error.message}\n${stderr}`, {
                            cause: error
                        })
                    );
                }
            }
        );
    });
}

async function runNode(directory: string, argumentList: readonly string[]): Promise<ScriptOutput> {
    return await runTypeTestProcess(directory, argumentList, []);
}

async function provisionCompiler(directory: string): Promise<void> {
    await cp(join(process.cwd(), 'node_modules/typescript-beta'), join(directory, 'node_modules/typescript-beta'), {
        recursive: true
    });
    await cp(join(process.cwd(), 'node_modules/@typescript'), join(directory, 'node_modules/@typescript'), {
        recursive: true
    });
}

async function writeCheckingProject(directory: string): Promise<void> {
    await writeFile(
        join(directory, 'case.mts'),
        consumerSource.replace('PROJECT_ROOT', function projectRoot() {
            return JSON.stringify(directory);
        })
    );
    await writeFile(
        join(directory, 'tsconfig.json'),
        JSON.stringify({
            compilerOptions: { module: 'NodeNext', target: 'ESNext', strict: true, skipLibCheck: true, types: [] },
            files: [ 'case.mts' ]
        })
    );
}

async function writeRunnerProject(directory: string, processModel: 'in-process' | 'supervised-process'): Promise<void> {
    await writeFile(
        join(directory, 'runner.mts'),
        `${engineCaseSource}
import {runIfMain} from '@overkill-dev/run';
await runIfMain(import.meta,testNode);`
    );
    await writeFile(
        join(directory, 'overkill.config.js'),
        `import {defineConfig} from '@overkill-dev/run/config';
import {family} from '@overkill-dev/type-test';
import {fileURLToPath} from 'node:url';
export const config=defineConfig({profiles:{types:{testFamily:family,
    execution:{processModel:'${processModel}',scheduling:'serial',maxConcurrency:1},
    files:{include:['runner.mts']},settings:{
    projectConfigPath:fileURLToPath(new URL('./tsconfig.json',import.meta.url)),
    compiler:{kind:'package',specifier:'typescript-beta',version:'7.1.0-beta'}}}}});`
    );
    await writeFile(
        join(directory, 'tsconfig.json'),
        JSON.stringify({
            compilerOptions: { module: 'NodeNext', target: 'ESNext', strict: true, skipLibCheck: true, types: [] },
            files: [ 'runner.mts' ]
        })
    );
}

async function wedgeCompilerOnExecution(directory: string): Promise<void> {
    const runner = join(directory, 'runner.mts');
    const config = join(directory, 'overkill.config.js');
    await writeFile(runner, `await import('./wedge-compiler.mjs' + '');\n${await readFile(runner, 'utf8')}`);
    const configText = await readFile(config, 'utf8');
    await writeFile(
        config,
        configText.replace(
            'testFamily:family,',
            'testFamily:family,timeouts:{collectionMilliseconds:30000,softMilliseconds:8000,hardMilliseconds:8000},'
        )
    );
    await writeFile(
        join(directory, 'wedge-compiler.mjs'),
        `
import { channel } from 'node:diagnostics_channel';
import { writeFileSync } from 'node:fs';
const compilers = [];
channel('child_process').subscribe(({process: child}) => {
    child.once('spawn', () => {
        if (child.spawnargs.includes('--api')) compilers.push(child);
    });
});
process.on('message', (envelope) => {
    if (envelope.correlationId !== 'supervised-run' || envelope.message?.kind !== 'assign') return;
    const [child] = compilers;
    if (compilers.length !== 1 || child.exitCode !== null) throw new Error('Expected the original compiler session.');
    writeFileSync('wedged-processes.json', JSON.stringify([process.pid, child.pid]));
    child.kill('SIGSTOP');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
});`
    );
}

async function waitForProcessExit(pid: number): Promise<void> {
    for (let attempt = 0; attempt < 50; attempt += 1) {
        try {
            process.kill(pid, 0);
        } catch (error: unknown) {
            if (error instanceof Error && Reflect.get(error, 'code') === 'ESRCH') {
                return;
            }
            throw error;
        }
        await delay(20);
    }
    throw new Error(`Owned process ${pid} still exists after shutdown.`);
}

async function waitForCompilerShutdown(directory: string): Promise<void> {
    const identities: unknown = JSON.parse(await readFile(join(directory, 'wedged-processes.json'), 'utf8'));
    if (!Array.isArray(identities) || identities.length !== 2) {
        throw new TypeError('Expected the analysis host and native compiler PIDs.');
    }
    const ownedProcesses = identities.map(function validatePid(pid: unknown) {
        if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 1) {
            throw new TypeError('Expected a process PID.');
        }
        return pid;
    });
    await Promise.all(ownedProcesses.map(waitForProcessExit));
}

type ConsumerMode = 'cli' | 'engine' | 'runner';

async function copyConsumerPackages(source: string, destination: string, mode: ConsumerMode): Promise<void> {
    const packages = {
        engine: [ 'engine', 'type-test' ],
        runner: [ 'engine', 'run', 'type-test' ],
        cli: [ 'engine', 'run', 'test', 'type-test' ]
    };
    const selectedPackages = packages[mode];
    for (const name of selectedPackages) {
        await cp(join(source, name), join(destination, name), { recursive: true });
    }
}

const callContractSource = `import { test, suite } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
function greet(name: string): string { return name ?? 'guest'; }
function supply(callback: (name: string) => void): void { callback('Ada'); }
export const testNode = suite('type contracts', [
    test('requires a name', scope => {
        scope.assert(types.ofCall(() => greet('Ada')).isAccepted());
        scope.assert(types.ofCall(function () { greet(); }).isRejected('argument-count'));
        return scope.assert.collect();
    }),
    test('infers the callback parameter', scope => {
        supply(name => { scope.assert(types.of(name).equal<string>()); });
        return scope.assert.collect();
    })
]);`;

async function runTypeTestCli(directory: string, args: readonly string[]): Promise<ScriptOutput> {
    return await runTypeTestProcess(
        directory,
        [ 'node_modules/@overkill-dev/test/packages/test/overkill.entry-point.js', ...args ],
        [ '--enable-source-maps' ]
    );
}

async function runCallContract(directory: string, source: string): Promise<ScriptOutput> {
    await writeFile(join(directory, 'runner.mts'), source);
    return await runTypeTestCli(directory, [ 'run', '--profile', 'types' ]);
}

async function assertCallContractPasses(assert: TestScope['assert'], directory: string): Promise<void> {
    const result = await runCallContract(directory, callContractSource);
    assert.equal(result.code, 0, { message: result.stdout + result.stderr });
}

const { table, test } = packageConsumer('packaged native type tests', function consumerFixture(consumerDirectory) {
    async function isolatedConsumer(mode: ConsumerMode): Promise<string> {
        const directory = await mkdtemp(join(consumerDirectory, 'overkill-type-test-consumer-'));

        const destination = join(directory, 'node_modules/@overkill-dev');
        await mkdir(destination, { recursive: true });
        await copyConsumerPackages(join(consumerDirectory, 'node_modules/@overkill-dev'), destination, mode);
        await provisionCompiler(directory);
        await sealConsumerDependencies(directory);
        await writeFile(join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
        return directory;
    }
    return { isolatedConsumer };
});

export const testNode = suite('packaged native type tests', [
    table({
        title: 'composes type-test file scopes with title selection',
        cases: [ 'in-process', 'supervised-process' ] as const,
        caseTitle: String,
        async test(scope) {
            const directory = await scope.resources.consumer.isolatedConsumer('cli');
            await checkFileTitleFiltering({
                assert: scope.assert,
                directory,
                processModel: scope.parameters,
                async run(args) {
                    return await runTypeTestCli(directory, args);
                }
            });
            return scope.assert.collect();
        }
    }),
    test('checks keys and tuple shapes through a packaged type table', async function (scope) {
        const directory = await scope.resources.consumer.isolatedConsumer('cli');
        await writeRunnerProject(directory, 'supervised-process');
        const result = await runCallContract(
            directory,
            `import { types as checks } from '@overkill-dev/type-test';
declare const event: unique symbol;
type Api = { readonly [event]?: string; [index: number]: string };
export const testNode = checks.table({
    title: 'packed type comparisons',
    cases: [
        { title: 'includes the event and index', assertions: () => [
            checks.of<Api>().hasKey<typeof event>(), checks.of<Api>().hasKey<0>()
        ] },
        { title: 'hides load', assertions: () => [checks.of<Api>().lacksKey<'load'>()] },
        { title: 'compares labeled tuple elements in order', assertions: () => [
            checks.of<readonly [id: string, code?: number]>().equal<readonly [string, number?]>(),
            checks.of<readonly [string]>().notEqual<[string]>(),
            checks.of<[string?]>().notEqual<[string | undefined]>(),
            checks.of<[boolean, ...string[]]>().notEqual<[boolean, string?]>(),
            checks.of<[string, number]>().notEqual<[number, string]>()
        ] }
    ]
});`
        );
        scope.assert.equal(result.code, 0, { message: result.stdout + result.stderr });
        scope.assert.includes(result.stdout, '3 pass');
        return scope.assert.collect();
    }),
    test('checks engine roots without the high-level distribution', async function (scope) {
        const { isolatedConsumer } = scope.resources.consumer;

        const directory = await isolatedConsumer('engine');
        await writeCheckingProject(directory);
        const result = await runNode(directory, [ 'case.mts' ]);
        scope.assert.equal(result.code, 0, { message: result.stderr });
        scope.assert.equal(result.stdout, 'native check passed\n');
        await scope.assert.rejects(async function () {
            return readdir(join(directory, 'compiler-timings'));
        }, { message: /ENOENT/u });
        return scope.assert.collect();
    }),
    test(
        'runs a registered profile through the public runner without the high-level distribution',
        async function (scope) {
            const { isolatedConsumer } = scope.resources.consumer;

            const directory = await isolatedConsumer('runner');
            await writeRunnerProject(directory, 'supervised-process');
            const result = await runNode(directory, [ 'runner.mts' ]);
            scope.assert.equal(result.code, 0, { message: result.stderr });
            scope.assert.includes(result.stdout, '1 pass');
            return scope.assert.collect();
        }
    ),
    table({
        title: 'fails the owning case when call or callback types regress',
        cases: [
            {
                title: 'requires a name',
                original: 'greet(name: string)',
                changed: 'greet(name?: string)',
                diagnostic: 'Call accepted'
            },
            {
                title: 'infers the callback parameter',
                original: 'callback: (name: string)',
                changed: 'callback: (name: string | number)',
                diagnostic: 'Type relation equal'
            }
        ],
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const directory = await scope.resources.consumer.isolatedConsumer('cli');
            await writeRunnerProject(directory, 'supervised-process');
            await assertCallContractPasses(scope.assert, directory);
            const { original, changed, title, diagnostic } = scope.parameters;
            const regression = await runCallContract(
                directory,
                callContractSource.replace(original, function replacement() {
                    return changed;
                })
            );
            scope.assert.equal(regression.code, 1, { message: regression.stdout + regression.stderr });
            scope.assert.includes(regression.stdout + regression.stderr, title);
            scope.assert.includes(regression.stdout + regression.stderr, diagnostic);
            await assertCallContractPasses(scope.assert, directory);
            return scope.assert.collect();
        }
    }),
    test('delivers the same original evidence through the engine and runner', async function (scope) {
        const { isolatedConsumer } = scope.resources.consumer;
        const directory = await isolatedConsumer('runner');
        await writeRunnerProject(directory, 'in-process');
        await writeParityProject(directory);
        const result = await runNode(directory, [ '--permission-audit', 'parity.mjs' ]);
        scope.assert.equal(result.code, 0, { message: result.stdout + result.stderr });
        scope.assert.includes(result.stdout, 'engine and runner delivered original-source evidence');
        return scope.assert.collect();
    }),
    table({
        title: 'reproduces recorded compiler work',
        cases: [ 'in-process', 'supervised-process' ] as const,
        caseTitle: String,
        async test(scope) {
            const { isolatedConsumer } = scope.resources.consumer;
            const directory = await isolatedConsumer('runner');
            await writeRunnerProject(directory, scope.parameters);
            const request = serializedTypeTestRequest({
                profile: 'types',
                record: true,
                selection: { kind: 'filter', filter: { kind: 'equals', field: 'title', value: 'native' } }
            });
            const program = String.raw`import {commandLineRunner} from '@overkill-dev/run/command-line';
import {readdir,readFile,writeFile} from 'node:fs/promises';
const cwd=process.cwd();
const source=await readFile('runner.mts','utf8');
await writeFile('runner.mts',source.replace('types.of<string>().equal<string>()','types.of<string>().equal<number>()'));
const original=await commandLineRunner.runTests({cwd,configPath:null,
    runRequest:${request}});
if(original.exitCode!==1||original.runResult?.summary.failed!==1) {
    throw new Error(original.fallbackDiagnostics.join('\n'));
}
const runs='.overkill/runs';
const [file]=await readdir(runs);
const record=JSON.parse(await readFile(runs+'/'+file,'utf8'));
const facts=record.facts.family;
const compiler=facts.preparation.compilers[0];
if(facts.version!=='4'||compiler.version!=='7.1.0-beta'||!compiler.projectFingerprint||
    !compiler.configuration.files.length||facts.collection.compilers[0].assertions.length!==1) {
    throw new Error('Missing original compiler evidence');
}
if(record.result.perTest[0].verdict!=='fail'||record.result.perTest[0].outcome.kind!=='fail') {
    throw new Error('Missing recorded relation failure');
}
const replay=()=>commandLineRunner.replayRun({cwd,configPath:null,arguments:[record.id]});
const reproduced=await replay();
if(reproduced.exitCode!==1||reproduced.runResult?.summary.failed!==1) {
    throw new Error(JSON.stringify(reproduced.fallbackDiagnostics));
}
const config=JSON.parse(await readFile('tsconfig.json','utf8'));
config.compilerOptions.strict=false;
await writeFile('tsconfig.json',JSON.stringify(config));
const drifted=await replay();
if(drifted.exitCode===0||drifted.runResult?.perTest.length)throw new Error('Admitted drifted source');
console.log('reproduced and rejected drift');`;
            const result = await runNode(directory, [ '--input-type=module', '--eval', program ]);
            scope.assert.equal(result.code, 0, { message: result.stdout + result.stderr });
            scope.assert.includes(result.stdout, 'reproduced and rejected drift');
            return scope.assert.collect();
        }
    }),
    test('hard timeout reaps a wedged analysis host and its native compiler', async function (scope) {
        const { isolatedConsumer } = scope.resources.consumer;
        const directory = await isolatedConsumer('runner');
        await writeRunnerProject(directory, 'supervised-process');
        await wedgeCompilerOnExecution(directory);
        const result = await runNode(directory, [ 'runner.mts' ]);
        scope.assert.equal(result.code, 1, { message: result.stderr });
        scope.assert.true(/hard timeout/iu.test(result.stdout + result.stderr), {
            message: result.stdout + result.stderr
        });
        scope.assert.includes(result.stdout, 'inconclusive');
        await waitForCompilerShutdown(directory);
        return scope.assert.collect();
    }),
    test('authoring and profile imports do not load the execution backend', async function (scope) {
        const { isolatedConsumer } = scope.resources.consumer;

        const directory = await isolatedConsumer('engine');
        const backend = join(
            directory,
            'node_modules/@overkill-dev/type-test/packages/type-test/family-backend.entry-point.js'
        );
        await readFile(backend);
        await rm(backend);
        const script = `import * as api from '@overkill-dev/type-test';
const {family,types}=api;
if(Object.keys(api).sort().join(',')!=='family,types')throw new Error('Unexpected type-test exports');
types.of(1).equal();types.of(1).assignableTo();types.of(1).notAssignableTo();
if(family.id!=='@overkill-dev/type-test')throw new Error('Missing family');
for(const subpath of ['profile','check']) {
    try { await import('@overkill-dev/type-test/'+subpath); throw new Error('Unexpected public subpath'); }
    catch(error) { if(error.code!=='ERR_PACKAGE_PATH_NOT_EXPORTED') throw error; }
}

console.log('lazy imports passed');`;
        const result = await runNode(directory, [ '--input-type=module', '--eval', script ]);
        scope.assert.equal(result.code, 0, { message: result.stderr });
        scope.assert.equal(result.stdout, 'lazy imports passed\n');
        return scope.assert.collect();
    })
]);
