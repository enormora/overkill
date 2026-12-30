import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { suite } from '@overkill-dev/test';
import { createProgram, ModuleKind, ScriptTarget } from 'typescript';
import { packageConsumer } from './support/package-consumer.ts';

import { consumerEnvironment } from './support/consumer-environment.ts';
import { consumerCompilerTypes, consumerTypeDiagnostics } from './support/consumer-types.ts';
import { propertyTypeScript } from './support/property-scripts.ts';

const lifecycleScript = `
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
const loaded = [];
const hooks = registerHooks({ load(url, context, nextLoad) {
    loaded.push(url);
    return nextLoad(url, context);
} });
const {
    orchestrator, normalizeConfig, RunCollectionError, createHistory, inspectRun, inspectCaseHistory, compareRuns
} = await import('@overkill-dev/run');
assert.equal(loaded.some(url => url.endsWith('/run-inspection.js')), false);
assert.equal(loaded.some(url => url.endsWith('/run-inspection-query.js')), false);
assert.equal(loaded.some(url => url.endsWith('/case-history-inspection.js')), false);
assert.equal(loaded.some(url => url.endsWith('/run-comparison.js')), false);
assert.equal(loaded.some(url => url.endsWith('/history-run-summaries.js')), false);
const cwd = await realpath(await mkdtemp(join(process.cwd(), 'collected-smoke-')));
const runtimeStateDir = '.overkill';
const historyPolicy = {detailedRunLimit: 2, automaticMaintenanceBudgetMilliseconds: 5000};
try {
    const engine = import.meta.resolve('@overkill-dev/engine');
    const configSource = 'export const config = ' + JSON.stringify({runtimeStateDir, history: historyPolicy}) + ';';
    await writeFile(join(cwd, 'overkill.config.js'), configSource);
    await writeFile(join(cwd, 'test.mjs'), \`
        import { createTestCase } from \${JSON.stringify(engine)};
        if (!globalThis.bootstrapReady) throw new Error('import before bootstrap');
        globalThis.importCount = (globalThis.importCount ?? 0) + 1;
        globalThis.scopes = [];
        export const testNode = createTestCase({
            annotations: {}, controls: {}, definitionLocations: [{kind: 'unknown'}], title: 'passes',
            body(scope) {
                globalThis.scopes.push(scope);
                scope.assert.equal(1, 1);
                return scope.assert.collect();
            }
        });
    \`);
    const command = {
        cwd, engine: {kind: 'default'},
        config: normalizeConfig({runtimeStateDir, history: historyPolicy, profiles: {microtest: {
            testFamily: 'microtest',
            runRecords: {persist: 'always'},
            timeouts: {collectionMilliseconds: 30000},
            files: {include: ['test.mjs']},
            execution: {processModel: 'in-process', scheduling: 'serial'}
        }}}),
        request: {
            baselineUpdateMode: 'none', capabilityRestrictions: {mode: 'enabled'}, capture: 'buffered',
            coverage: false, record: false, lastFailed: false, diagnosticVolume: 'bounded',
            execution: {mode: 'profile-default'},
            measureProcessUsage: null, order: 'plan', paths: [], profile: 'microtest',
            processBudgetOverrides: null, processUsageSamplingIntervalMilliseconds: null,
            seed: {value: 42n}, selection: {kind: 'all'}, shard: {index: 1, total: 1},
            timingCollection: 'profile-default', verbose: false, workers: null
        }
    };
    const initialized = await orchestrator.initialize(command);
    assert.equal(globalThis.importCount, undefined);
    globalThis.bootstrapReady = true;
    const collected = await initialized.collect();
    assert.equal(await initialized.collect(), collected);
    const recordsPath = join(cwd, '.overkill', 'runs');
    await assert.rejects(readdir(recordsPath), {code: 'ENOENT'});
    const first = await collected.run({selection: {kind: 'all'}});
    const second = await collected.runWithReporterDelivery({selection: {kind: 'all'}});
    assert.deepEqual([first.status, second.result.status], ['passed', 'passed']);
    assert.deepEqual(first.maintenanceDiagnostics, []);
    assert.deepEqual(second.result.maintenanceDiagnostics, []);
    assert.equal(loaded.some(url => url.endsWith('/storage-retention.js')), false);
    assert.equal(loaded.some(url => url.endsWith('/storage-maintenance.js')), false);
    assert.equal(loaded.some(url => url.endsWith('/storage-reclamation.js')), false);
    assert.equal(loaded.some(url => url.endsWith('/storage-recovery.js')), false);
    const recordFiles = (await readdir(recordsPath)).filter(file => file.endsWith('.json'));
    assert.equal(recordFiles.length, 2);
    assert.equal(loaded.some(url => url.endsWith('/history-run-summaries.js')), false);
    assert.equal(loaded.some(url => url.endsWith('/run-inspection-record.js')), false);
    const summaries = await createHistory({projectRoot: cwd, config: command.config}).list();
    assert.equal(summaries.length, 2);
    assert.equal(loaded.some(url => url.endsWith('/history-run-summaries.js')), true);
    hooks.deregister();
    const history = await inspectCaseHistory({
        runtimeStateDir: join(cwd, '.overkill'), projectRoot: cwd, caseId: first.perTest[0].id
    });
    assert.equal(history.kind, 'recorded');
    assert.equal(history.counters.passed, 2);
    const availability = history.observations.map(observation => observation.detailAvailability);
    assert.deepEqual(availability, ['available', 'available']);
    const { commandLineRunner } = await import('@overkill-dev/run/command-line');
    const shown = await commandLineRunner.history.case({cwd, configPath: null, file: 'test.mjs', title: 'passes'});
    assert.equal(shown.exitCode, 0, shown.fallbackDiagnostics.join(', '));
    assert.ok(shown.stdoutLines.includes('Passed 2, failed 0, skipped 0, inconclusive 0'));
    const [beforeId, afterId] = recordFiles.map(file => file.slice(0, -5));
    const compared = await compareRuns({runtimeStateDir: join(cwd, '.overkill'), beforeId, afterId});
    assert.equal(compared.kind, 'compared');
    assert.deepEqual(compared.newlyFailing, []);
    const comparison = await commandLineRunner.history.compare({cwd, configPath: null, beforeId, afterId});
    assert.equal(comparison.exitCode, 0, comparison.fallbackDiagnostics.join(', '));
    assert.ok(comparison.stdoutLines.some(line => line.includes('Newly failing 0, recovered 0')));
    for (const file of recordFiles) {
        const record = JSON.parse(await readFile(join(recordsPath, file), 'utf8'));
        assert.equal(record.status, 'completed');
        assert.equal(record.result.status, 'passed');
        assert.deepEqual(record.facts.execution.runRecords, {persist: true, reasons: ['profile']});
        const inspection = await inspectRun({runtimeStateDir: join(cwd, '.overkill'), runId: record.id});
        assert.equal(inspection.kind, 'detailed');
        assert.equal(inspection.entries.find(entry => entry.kind === 'summary').value.passed, 1);
    }
    assert.equal(globalThis.importCount, 1);
    assert.equal(globalThis.scopes.length, 2);
    assert.notEqual(globalThis.scopes[0], globalThis.scopes[1]);
    const third = await collected.run({selection: {kind: 'all'}});
    assert.equal(third.status, 'passed');
    assert.deepEqual(third.maintenanceDiagnostics, []);
    const retainedRecords = (await readdir(recordsPath)).filter(file => file.endsWith('.json'));
    assert.equal(retainedRecords.length, 3);
    const retained = await Promise.all(retainedRecords.map(async file =>
        JSON.parse(await readFile(join(recordsPath, file), 'utf8'))));
    assert.deepEqual(retained.map(record => record.detail).sort(), ['compact', 'detailed', 'detailed']);
    const compact = retained.find(record => record.detail === 'compact');
    assert.ok(compact);
    assert.equal(compact.replayPlan, null);
    assert.equal(compact.result.status, 'passed');
    assert.equal(retainedRecords.some(file => !recordFiles.includes(file)), true);
    assert.deepEqual(second.undeliveredRunnerErrors, []);
    assert.equal(typeof RunCollectionError, 'function');
    const controller = new AbortController();
    controller.abort();
    const cancelled = await orchestrator.run({
        ...command,
        config: normalizeConfig({runtimeStateDir, history: historyPolicy, profiles: {microtest: {
            testFamily: 'microtest',
            timeouts: {collectionMilliseconds: 30000},
            files: {include: ['test.mjs']},
            execution: {processModel: 'supervised-process', scheduling: 'serial'}
        }}})
    }, {timing: null, signal: controller.signal});
    assert.equal(cancelled.status, 'failed');
    assert.equal(cancelled.runnerErrors[0].subtype, 'crash');
    assert.equal(cancelled.runnerErrors[0].attributedTo, null);
    assert.ok(cancelled.runnerErrors[0].message.includes('cancelled'),cancelled.runnerErrors[0].message);
    assert.equal(globalThis.importCount, 1);
    await writeFile(join(cwd, 'nested.test.mjs'),
        'import {createRoot,createTestCase,createTestPlan,execute} from '+JSON.stringify(engine)+';'+
        'const metadata={annotations:{},controls:{},definitionLocations:[{kind:"unknown"}]};'+
        'export const testNode=createTestCase({...metadata,title:"outer case",async body(scope){'+
        'const inner=createTestCase({...metadata,title:"inner rejection",async body(innerScope){'+
        'innerScope.assert.true(true);const assertions=innerScope.assert.collect();'+
        'Promise.reject(new Error("nested rejection"));await new Promise(resolve=>setImmediate(resolve));'+
        'return assertions;}});'+
        'const result=await execute(createTestPlan(createRoot({...metadata,title:"inner",children:[inner]})));'+
        'scope.assert.equal(result.status,"failed");'+
        'scope.assert.equal(result.runnerErrors.length,1);'+
        'scope.assert.equal(result.runnerErrors[0].subtype,"unhandled-rejection");'+
        'scope.assert.equal(result.runnerErrors[0].attributedTo.title,"inner rejection");'+
        'return scope.assert.collect();}});');
    for (const processModel of ['in-process','supervised-process']) {
        const nested = await orchestrator.run({
            ...command,
            config: normalizeConfig({runtimeStateDir, history: historyPolicy, profiles: {microtest: {
                testFamily: 'microtest',
                timeouts: {collectionMilliseconds: 30000},
                files: {include: ['nested.test.mjs']},
                execution: {processModel, scheduling: 'serial'}
            }}})
        });
        assert.equal(nested.status, 'passed', JSON.stringify(nested));
        assert.deepEqual(nested.runnerErrors, []);
        assert.equal(nested.summary.passed, 1);
    }
    const replaySource = 'import {createTestCase} from '+JSON.stringify(engine)+';'+
        'export const testNode=createTestCase({annotations:{},controls:{},definitionLocations:[{kind:"unknown"}],'+
        'title:"replay source",body(scope){scope.assert.true(true);return scope.assert.collect();}});';
    await writeFile(join(cwd, 'replay.test.mjs'), replaySource);
    const replayCommand = {...command,request:{...command.request,paths:['replay.test.mjs']}};
    const recorded = await orchestrator.run(replayCommand);
    assert.equal(recorded.summary.passed, 1);
    const replayRecordFile = (await readdir(recordsPath)).filter(file => file.endsWith('.json')).sort().at(-1);
    const replayRecordText = await readFile(join(recordsPath, replayRecordFile), 'utf8');
    const replayRecord = JSON.parse(replayRecordText);
    await writeFile(join(cwd, 'replay.test.mjs'), replaySource.replace('assert.true(true)', 'assert.true(false)'));
    const replayed = await orchestrator.replayWithReporterDelivery({
        cwd,config:command.config,signal:null,diagnosticVolume:null,runId:replayRecord.id
    });
    assert.equal(replayed.result.summary.failed, 1, JSON.stringify(replayed.result));
    assert.deepEqual(replayed.undeliveredRunnerErrors, []);
    assert.equal(await readFile(join(recordsPath, replayRecordFile), 'utf8'), replayRecordText);
    assert.equal(typeof orchestrator.replayWitness, 'function');
    const {withWitnessReplay} = await import('@overkill-dev/resources');
    assert.equal(typeof withWitnessReplay, 'function');
    process.stdout.write('packaged collected lifecycle passed\\n');
} finally {
    await rm(cwd, {recursive: true, force: true});
}
`;

const { test } = packageConsumer('packaged public runner lifecycle', function consumerFixture(consumerDirectory) {
    async function executeLifecycleScript(): Promise<string> {
        return new Promise(function launchConsumer(resolve, reject) {
            execFile(process.execPath, [
                '--disable-warning=PERM0004',
                '--input-type=module',
                '--eval',
                lifecycleScript
            ], {
                env: consumerEnvironment(consumerDirectory),
                cwd: consumerDirectory,
                timeout: 30_000
            }, function collectOutput(error, stdout) {
                if (error instanceof Error) {
                    reject(error);
                } else {
                    resolve(stdout);
                }
            });
        });
    }
    return { consumerDirectory, executeLifecycleScript };
});

export const testNode = suite('packaged public runner lifecycle', [
    test(
        'compiles consumers across installed engine, runner, reporter, and property declarations',
        async function (scope) {
            const { consumerDirectory } = scope.resources.consumer;

            const sourcePath = path.join(consumerDirectory, 'run-consumer.mts');
            await writeFile(
                sourcePath,
                `
                import { createPlainOutputRenderer, createTestCase, defineReporter } from '@overkill-dev/engine';
                import { normalizeConfig, runIfMain } from '@overkill-dev/run';
                const testNode = createTestCase({
                    annotations: {}, controls: {}, definitionLocations: [{ kind: 'unknown' }], title: 'consumer',
                    body(scope) { scope.assert.true(true); return scope.assert.collect(); }
                });
                const reporter = defineReporter(() => ({
                    dispose: null, kind: 'final-result', name: 'consumer', sinks: [], onResult() {}
                }));
                const outputRenderer = createPlainOutputRenderer();
                normalizeConfig({ reporters: [reporter], outputRenderer });
                await runIfMain(import.meta, testNode, { reporters: [reporter], outputRenderer });
            `
            );
            const propertySourcePath = path.join(consumerDirectory, 'property-consumer.mts');
            await writeFile(propertySourcePath, propertyTypeScript);
            const program = createProgram([ sourcePath, propertySourcePath ], {
                ...consumerCompilerTypes,
                module: ModuleKind.NodeNext,
                target: ScriptTarget.ESNext,
                strict: true,
                noEmit: true,
                types: [ 'node' ]
            });
            scope.assert.deepEqual(
                await consumerTypeDiagnostics(program, consumerDirectory),
                []
            );
            return scope.assert.collect();
        }
    ),
    test('consumer bootstraps before imports and reruns the public collected handle', async function (scope) {
        const { executeLifecycleScript } = scope.resources.consumer;

        scope.assert.equal(await executeLifecycleScript(), 'packaged collected lifecycle passed\n');
        return scope.assert.collect();
    })
]);
