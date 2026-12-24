import { rm } from 'node:fs/promises';

import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { table, suite, test } from '@overkill-dev/test';

import { defaultAttachmentLimits } from '../../engine/runtime-attachment.ts';

import { orchestrator } from '../../run/run-orchestrator.entry-point.ts';
import { defaultCoveragePolicy, normalizeHistoryPolicy } from '../../config/defaults.ts';
import type { RunCommand, RunRequest } from '../../run/run-types.ts';
import type { NormalizedConfig, MicrotestProcessModel, Scheduling } from '../../config/types.ts';

import { isolatedRunStateDirectory } from '../../test-support/run-command-factory.ts';
import {
    type DefinedReporter,
    type Reporter,
    defineReporter,
    defaultFailureArtifactPolicy,
    defineOutputRenderer
} from '../../packages/engine/engine.entry-point.ts';

const fixtureTimeouts = { collectionMilliseconds: 15_000, hardMilliseconds: 1000, softMilliseconds: 500 };
const typeScriptCollectionTimeouts = { ...fixtureTimeouts, collectionMilliseconds: 60_000 };
const typedRuleTimeouts = { ...typeScriptCollectionTimeouts, hardMilliseconds: 30_000, softMilliseconds: 20_000 };

const consolePolicyFixturePath = 'source/integration-tests/runtime/fixtures/console-policy.test.ts';
const envPolicyFixturePath = 'source/integration-tests/runtime/fixtures/env-policy.test.ts';
const fsWritePolicyFixturePath = 'source/integration-tests/runtime/fixtures/fs-write-policy.test.ts';
const fsWritePolicyOutputPath = 'target/fs-write-policy-output.txt';
const integrationUnrestrictedRuntimeFixturePath =
    'source/integration-tests/runtime/fixtures/integration-unrestricted-runtime.test.ts';
const integrationUnrestrictedRuntimeOutputPath = 'target/integration-unrestricted-runtime-output.txt';
const ipcPolicyFixturePath = 'source/integration-tests/runtime/fixtures/ipc-policy.test.ts';
const timerPolicyFixturePath = 'source/integration-tests/runtime/fixtures/timer-policy.test.ts';

type PolicyFixture = {
    readonly expectedCapability: Readonly<Record<MicrotestProcessModel, string>>;
    readonly name: string;
    readonly path: string;
};

const memoryReporter = defineReporter(function createMemoryReporter(): Reporter {
    return {
        dispose: null,
        kind: 'real-time',
        name: 'memory',
        onEvent() {
            return undefined;
        },
        onFinish: null,
        sinks: [ { kind: 'memory' } ]
    };
});

function createRunRequest(paths: readonly string[]): RunRequest {
    return {
        diagnosticVolume: 'bounded',
        baselineUpdateMode: 'none',
        capabilityRestrictions: { mode: 'enabled' },
        capture: 'buffered',
        record: false,
        recordForMerge: false,
        lastFailed: false,
        coverage: false,
        debug: { mode: 'off', selectors: [] },
        execution: { mode: 'profile-default' },
        measureProcessUsage: null,
        order: 'seeded',
        paths,
        profile: 'microtest',
        processBudgetOverrides: null,
        processUsageSamplingIntervalMilliseconds: null,
        seed: { value: 42n },
        selection: { kind: 'all' },
        shard: { index: 1, total: 1 },
        timingCollection: 'profile-default',
        verbose: false,
        workers: null
    };
}

function createIntegrationRunRequest(): RunRequest {
    return {
        ...createRunRequest([ integrationUnrestrictedRuntimeFixturePath ]),
        profile: 'integration'
    };
}

function createRunConfig(
    processModel: MicrotestProcessModel,
    scheduling: Scheduling,
    timeouts: Readonly<typeof fixtureTimeouts>
): NormalizedConfig {
    return {
        history: normalizeHistoryPolicy({}),
        loader: { sourceMaps: false, stripMode: 'strip-only' },
        outputRenderer: defineOutputRenderer(function createOutputRenderer() {
            return {
                render() {
                    return '';
                }
            };
        }),
        profiles: {
            microtest: {
                failureArtifacts: defaultFailureArtifactPolicy,
                baselines: { adapters: [], directory: 'test-baselines', snapshots: false, stale: 'fail' },
                coverage: defaultCoveragePolicy,
                execution: { maxConcurrency: 5, processModel, scheduling },
                files: null,
                reporters: null,
                processUsage: {
                    budgets: {
                        activeResourceCount: null,
                        javaScriptEngineHeapBytes: null,
                        residentSetBytes: null,
                        residentSetGrowthBytesPerSecond: null
                    },
                    measure: false,
                    samplingIntervalMilliseconds: 100
                },
                testFamily: 'microtest',
                runRecords: { persist: 'on-demand' },
                timings: { collection: 'summary' },
                timeouts
            }
        },
        reporters: [ memoryReporter ],
        runtimeStateDir: isolatedRunStateDirectory()
    };
}

function createIntegrationRunConfig(reporter: DefinedReporter): NormalizedConfig {
    return {
        history: normalizeHistoryPolicy({}),
        loader: { sourceMaps: false, stripMode: 'strip-only' },
        outputRenderer: defineOutputRenderer(function createOutputRenderer() {
            return {
                render() {
                    return '';
                }
            };
        }),
        profiles: {
            integration: {
                property: null,
                failureArtifacts: defaultFailureArtifactPolicy,
                baselines: { adapters: [], directory: 'test-baselines', snapshots: false, stale: 'fail' },
                attachments: defaultAttachmentLimits,
                retries: null,
                execution: {
                    maxConcurrency: 5,
                    processModel: 'supervised-process',
                    scheduling: 'concurrent'
                },
                files: {
                    exclude: [],
                    include: [ integrationUnrestrictedRuntimeFixturePath ]
                },
                reporters: null,
                processUsage: {
                    budgets: {
                        activeResourceCount: null,
                        javaScriptEngineHeapBytes: null,
                        residentSetBytes: null,
                        residentSetGrowthBytesPerSecond: null
                    },
                    measure: false,
                    samplingIntervalMilliseconds: 100
                },
                testFamily: 'integration',
                runRecords: { persist: 'on-demand' },
                timings: { collection: 'summary' },
                timeouts: {
                    collectionMilliseconds: fixtureTimeouts.collectionMilliseconds,
                    hardMilliseconds: 7000,
                    softMilliseconds: 5000
                }
            }
        },
        reporters: [ reporter ],
        runtimeStateDir: isolatedRunStateDirectory()
    };
}

function createRunCommand(paths: readonly string[], config: NormalizedConfig): RunCommand {
    return {
        config,
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: createRunRequest(paths)
    };
}

function deleteEnvironmentValue(name: string): void {
    const environment: unknown = Reflect.get(process, 'env');

    if (typeof environment === 'object' && environment !== null) {
        Reflect.deleteProperty(environment, name);
    }
}

async function cleanupPolicyFixture(path: string): Promise<void> {
    if (path === envPolicyFixturePath) {
        deleteEnvironmentValue('OVERKILL_CASE_POLICY_FIXTURE');
    }

    if (path === fsWritePolicyFixturePath) {
        await rm(fsWritePolicyOutputPath, { force: true });
    }
}

function isRecord(value: unknown): value is Readonly<Record<PropertyKey, unknown>> {
    return typeof value === 'object' && value !== null;
}

function recordValue(value: unknown, key: string): unknown {
    return isRecord(value) && Object.hasOwn(value, key) ? value[key] : null;
}

function runnerErrorCapability(error: unknown): string | null {
    const capability = recordValue(recordValue(error, 'cause'), 'capability');

    return typeof capability === 'string' ? capability : null;
}

function runnerErrorCapabilities(result: Awaited<ReturnType<typeof orchestrator.run>>): readonly string[] {
    return result.runnerErrors.flatMap(function toCapability(error) {
        const capability = runnerErrorCapability(error);

        return capability ?? [];
    });
}

function capabilityCount(capabilities: readonly string[], capability: string): number {
    return capabilities
        .filter(function isCapability(candidate) {
            return candidate === capability;
        })
        .length;
}

const policyFixtures: readonly PolicyFixture[] = [
    {
        expectedCapability: {
            'in-process': 'console',
            'supervised-process': 'console'
        },
        name: 'console output',
        path: consolePolicyFixturePath
    },
    {
        expectedCapability: {
            'in-process': 'process-env',
            'supervised-process': 'process-env'
        },
        name: 'process.env mutation',
        path: envPolicyFixturePath
    },
    {
        expectedCapability: {
            'in-process': 'timer',
            'supervised-process': 'timer'
        },
        name: 'timer creation',
        path: timerPolicyFixturePath
    },
    {
        expectedCapability: {
            'in-process': 'child-process',
            'supervised-process': 'child-process'
        },
        name: 'ipc listener registration',
        path: ipcPolicyFixturePath
    },
    {
        expectedCapability: {
            'in-process': 'fs-read',
            'supervised-process': 'fs-write'
        },
        name: 'filesystem write',
        path: fsWritePolicyFixturePath
    }
];

const policyProcessModels: readonly {
    readonly processModel: MicrotestProcessModel;
    readonly scheduling: Scheduling;
}[] = [
    {
        processModel: 'in-process',
        scheduling: 'serial'
    },
    {
        processModel: 'supervised-process',
        scheduling: 'concurrent'
    }
];

export const testNode = suite('Runner capability policy', [
    test('collects supervised microtests that import TypeScript', async function (scope) {
        const fixture = 'source/integration-tests/runtime/fixtures/typescript-bootstrap.test.ts';
        const result = await orchestrator.run(createRunCommand(
            [ fixture ],
            createRunConfig('supervised-process', 'concurrent', typeScriptCollectionTimeouts)
        ));

        scope.assert.equal(result.summary.passed, 1);
        scope.assert.deepEqual(result.runnerErrors, []);
        return scope.assert.collect();
    }),
    test('runs typed ESLint rule examples with supervised permissions', async function (scope) {
        const fixture = 'source/integration-tests/runtime/fixtures/managed-typescript-parser.test.ts';
        const result = await orchestrator.run(createRunCommand(
            [ fixture ],
            createRunConfig('supervised-process', 'concurrent', typedRuleTimeouts)
        ));

        scope.assert.equal(result.summary.passed, 1, { message: JSON.stringify(result.perTest[0]?.outcome) });
        scope.assert.deepEqual(result.runnerErrors, []);
        return scope.assert.collect();
    }),
    test('collects supervised microtests after a no-op environment deletion', async function (scope) {
        const fixture = 'source/integration-tests/runtime/fixtures/absent-environment-delete.test.ts';
        const result = await orchestrator.run(createRunCommand(
            [ fixture ],
            createRunConfig('supervised-process', 'concurrent', fixtureTimeouts)
        ));

        scope.assert.equal(result.summary.passed, 1);
        scope.assert.deepEqual(result.runnerErrors, []);
        return scope.assert.collect();
    }),
    table({
        title: 'enforces microtest capability restrictions',
        cases: policyFixtures.flatMap(function createPolicyFixtureTests(fixture) {
            return policyProcessModels.map(function createPolicyFixtureProcessTest(model) {
                return { fixture, model };
            });
        }),
        caseTitle({ fixture, model }) {
            return [ model.processModel, fixture.name ].map(String).join(', ');
        },
        async test({ assert: assertContext, parameters: { fixture, model } }) {
            const result = await orchestrator.run(createRunCommand(
                [ fixture.path ],
                createRunConfig(model.processModel, model.scheduling, fixtureTimeouts)
            ));
            const [ testResult ] = result.perTest;
            const capabilities = runnerErrorCapabilities(result);

            await cleanupPolicyFixture(fixture.path);
            assertContext(defineCompositeAssertion({
                name: 'enforces microtest capability restrictions',
                assert(check) {
                    return check.group([
                        check.equal(testResult?.verdict, 'runtime-policy'),
                        check.equal(result.summary.runtimePolicy, 1)
                    ]);
                }
            }));
            assertContext.equal(capabilities.includes(fixture.expectedCapability[model.processModel]), true);
            const consolidatedProcessEnvironmentErrorsModel: MicrotestProcessModel = model.processModel;
            if (fixture.path === envPolicyFixturePath) {
                assertContext.equal(
                    capabilityCount(
                        capabilities,
                        fixture.expectedCapability[consolidatedProcessEnvironmentErrorsModel]
                    ),
                    1
                );
            }

            return assertContext.collect();
        }
    }),
    test('integration profiles ignore microtest capability restrictions', async function (scope) {
        const result = await orchestrator.run({
            config: createIntegrationRunConfig(memoryReporter),
            cwd: process.cwd(),
            engine: { kind: 'default' },
            request: createIntegrationRunRequest()
        });
        const [ testResult ] = result.perTest;

        await rm(integrationUnrestrictedRuntimeOutputPath, { force: true });
        scope.assert.equal(testResult?.verdict, 'pass', {
            message: JSON.stringify({ outcome: testResult?.outcome, runnerErrors: result.runnerErrors })
        });
        scope.assert.equal(result.summary.runtimePolicy, 0);
        scope.assert.equal(result.runnerErrors.length, 0);

        return scope.assert.collect();
    })
]);
