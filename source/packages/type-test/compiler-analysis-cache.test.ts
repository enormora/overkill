import { suite, table, test } from '@overkill-dev/test';
import {
    createRoot,
    createTestCase,
    createTestPlan,
    createRunResult,
    singleAttemptResult,
    workIdentityKey,
    type FamilyPreparationInput,
    type TestPlan
} from '../engine/engine.entry-point.ts';
import { prepareWithCompilerAnalysisUsing, type CompilerAnalysisRuntime } from './compiler-analysis-cache.ts';
import type { CompilerAnalysis, CompilerAnalysisEntry } from './compiler-analysis-store.ts';
import type { CachedCompilerProject } from './cached-compiler-project.ts';
import { failedCompilerExecution } from './compiler-plan.ts';
import type { CheckerExecution, CheckerPreparation } from './checker-plan.ts';
import type { TypeTestSettings } from './profile-settings.ts';

const settings: TypeTestSettings = { projectConfigPath: '/project/tsconfig.json' };
const preparationFacts = { compiler: 'original' };
const collectionFacts = { assertions: 2 };
const executionFacts = { checked: 2 };
const compiler = { version: '7.1.1-rc', packageUrl: 'file:///compiler', files: [], resolutions: [] };
const project = {
    projectConfigPath: settings.projectConfigPath,
    projectFingerprint: 'config',
    inputs: { files: [], directories: [], probes: [], directoryEntries: [], stats: [], realPaths: [] },
    sources: []
};
const metadata = { annotations: {}, controls: {}, definitionLocations: [ { kind: 'unknown' } ] } as const;
const plan = createTestPlan(createRoot({
    title: 'compiler assertions',
    annotations: {},
    controls: {},
    children: [ 'first', 'second' ].map(function defineCase(title) {
        return createTestCase({
            ...metadata,
            title,
            body(scope) {
                return scope.assert.collect();
            }
        });
    })
}));
const timing = {
    startedAtMicroseconds: 0,
    completedAtMicroseconds: 0,
    testExecutionWallTimeMicroseconds: 0,
    leakDiagnostics: { activeResources: { kind: 'observed' }, promises: { kind: 'observed' } },
    processUsage: null,
    planStatus: 'planned'
} as const;

function prepareInput(signal: AbortSignal): FamilyPreparationInput<TypeTestSettings> {
    return {
        signal,
        settings,
        testPlan: plan,
        projectRoot: '/project',
        expandVariants() {
            return plan;
        }
    };
}

function passingResult(selected: TestPlan): CheckerExecution {
    const cases = selected.cases.map(function pass(testCase) {
        return singleAttemptResult(
            {
                id: testCase.id,
                workId: testCase.workId,
                definitionLocations: metadata.definitionLocations,
                outcome: { kind: 'pass' },
                verdict: 'pass',
                durationMicroseconds: 0
            },
            { index: 0 }
        );
    });
    return { facts: executionFacts, result: createRunResult(selected, cases, [], timing) };
}

type CacheScenario = [
    'hit',
    'miss',
    'changed-input',
    'changed-backend',
    'unavailable',
    'overridden',
    'restore-error'
][number];
const readableScenarios: ReadonlySet<CacheScenario> = new Set([ 'hit', 'changed-input', 'restore-error' ]);
type CacheFixture = {
    readonly runtime: CompilerAnalysisRuntime;
    readonly fresh: () => Promise<CheckerPreparation>;
    readonly saved: readonly CompilerAnalysisEntry[];
    readonly activity: readonly string[];
};

function cachedAnalysis(): CompilerAnalysis {
    return {
        compiler,
        project,
        key: 'cached',
        preparation: preparationFacts,
        collection: collectionFacts,
        execution: executionFacts,
        work: plan.cases.map(function work(testCase) {
            return workIdentityKey(testCase.workId);
        })
    };
}

function makeProject(analysis: CompilerAnalysis, onClose: () => void): CachedCompilerProject {
    return {
        analysis,
        compiler,
        verification: {
            async verify() {
                return new Map();
            },
            close() {
                throw new Error('Close the cached project through its owner.');
            }
        },
        async close() {
            onClose();
        }
    };
}

function setupCache(scenario: CacheScenario): CacheFixture {
    const activity: string[] = [];
    const saved: CompilerAnalysisEntry[] = [];
    let identities = 0;
    let verifications = 0;
    return {
        saved,
        activity,
        async fresh() {
            activity.push('prepare fresh');
            return {
                testPlan: plan,
                facts: preparationFacts,
                async collect(selected) {
                    return {
                        facts: collectionFacts,
                        async execute() {
                            return passingResult(selected);
                        }
                    };
                },
                async dispose() {
                    activity.push('dispose fresh');
                }
            };
        },
        runtime: {
            hasOverrides() {
                return scenario === 'overridden';
            },
            async path() {
                return scenario === 'unavailable' ? null : '/cache/analysis';
            },
            async identity() {
                identities += 1;
                return scenario === 'changed-backend' && identities > 1 ? 'changed' : 'original';
            },
            async read() {
                activity.push('read cache');
                return readableScenarios.has(scenario) ? cachedAnalysis() : null;
            },
            async restore({ analysis }) {
                if (scenario === 'restore-error') {
                    throw new Error('Cached compiler unavailable.');
                }
                return makeProject(analysis, function close() {
                    activity.push('close cached');
                });
            },
            async verify() {
                verifications += 1;
                activity.push('verify cached');
                if (scenario === 'changed-input' && verifications > 1) {
                    throw new Error('Compiler input changed.');
                }
            },
            async checkCancellation(signal) {
                signal.throwIfAborted();
            },
            failedExecution: failedCompilerExecution,
            async save(_path, entry) {
                saved.push(entry);
            }
        }
    };
}

export const testNode = suite('compiler analysis cache', [
    test('rechecks inputs and returns the cached outcomes without preparing the compiler', async function (scope) {
        const fixture = setupCache('hit');
        const prepared = await prepareWithCompilerAnalysisUsing(
            prepareInput(scope.signal),
            settings,
            fixture.fresh,
            fixture.runtime
        );
        const collected = await prepared.collect(plan, scope.signal);
        const execution = await collected.execute(scope.signal);
        await prepared.dispose();
        scope.assert.deepEqual(
            execution.result.perTest.map(function verdict(testCase) {
                return testCase.verdict;
            }),
            [ 'pass', 'pass' ]
        );
        scope.assert.deepEqual<unknown, unknown>(execution.facts, executionFacts);
        scope.assert.deepEqual(fixture.activity, [ 'read cache', 'verify cached', 'verify cached', 'close cached' ]);
        return scope.assert.collect();
    }),
    test('checks the selected subset with a fresh compiler and disposes both preparations', async function (scope) {
        const fixture = setupCache('hit');
        const prepared = await prepareWithCompilerAnalysisUsing(
            prepareInput(scope.signal),
            settings,
            fixture.fresh,
            fixture.runtime
        );
        const collected = await prepared.collect({ ...plan, cases: [ plan.cases[0] ] }, scope.signal);
        const execution = await collected.execute(scope.signal);
        await prepared.dispose();
        scope.assert.equal(execution.result.perTest.length, 1);
        scope.assert.deepEqual(fixture.activity, [
            'read cache',
            'verify cached',
            'prepare fresh',
            'close cached',
            'dispose fresh'
        ]);
        return scope.assert.collect();
    }),
    test(
        'reports changed input between collection and execution instead of returning cached passes',
        async function (scope) {
            const fixture = setupCache('changed-input');
            const prepared = await prepareWithCompilerAnalysisUsing(
                prepareInput(scope.signal),
                settings,
                fixture.fresh,
                fixture.runtime
            );
            const collected = await prepared.collect(plan, scope.signal);
            const execution = await collected.execute(scope.signal);
            await prepared.dispose();
            scope.assert.equal(execution.result.status, 'failed');
            scope.assert.equal(execution.result.runnerErrors[0]?.message, 'Compiler input changed.');
            return scope.assert.collect();
        }
    ),
    table({
        title: 'checks with the compiler when cached analysis cannot be reused',
        cases: [
            { scenario: 'miss', saves: 1 },
            { scenario: 'changed-backend', saves: 0 },
            { scenario: 'unavailable', saves: 0 },
            { scenario: 'overridden', saves: 0 },
            { scenario: 'restore-error', saves: 1 }
        ] as const,
        caseTitle({ scenario }) {
            return scenario;
        },
        async test(scope) {
            const fixture = setupCache(scope.parameters.scenario);
            const prepared = await prepareWithCompilerAnalysisUsing(
                prepareInput(scope.signal),
                settings,
                fixture.fresh,
                fixture.runtime
            );
            const collected = await prepared.collect(plan, scope.signal);
            const execution = await collected.execute(scope.signal);
            await prepared.dispose();
            scope.assert.equal(execution.result.status, 'passed');
            scope.assert.true(fixture.activity.includes('prepare fresh'));
            scope.assert.equal(fixture.saved.length, scope.parameters.saves);
            return scope.assert.collect();
        }
    })
]);
