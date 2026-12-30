import { rm } from 'node:fs/promises';
import { table, type TestScope, suite, test } from '@overkill-dev/test';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';

import { z } from 'zod/v4';
import { schemaIssueMessage } from '../../test-support/schema-issue-message.ts';
import type {
    normalizeConfig as normalizePropertyConfig,
    orchestrator as propertyOrchestrator,
    RunCommand
} from '../../packages/run/run.entry-point.ts';
import { defaultRunRequest, isolatedRunStateDirectory } from '../../test-support/run-command-factory.ts';
import type { defineReporter as createReporter, RunResult } from '../../packages/engine/engine.entry-point.ts';
import {
    integrationFixtureUrl,
    integrationSdkEntryPoint
} from '../../test-support/integration-sdk.ts';
import type { propertyTrialCounter as trialCounter } from './fixtures/property-console-state.ts';

const fixtureDirectory = 'source/integration-tests/runtime/fixtures/';
const runUrl = integrationSdkEntryPoint('run/run.entry-point');
const engineUrl = integrationSdkEntryPoint('engine/engine.entry-point');
const counterUrl = integrationFixtureUrl(`${fixtureDirectory}property-console-state.ts`);
const { normalizeConfig, orchestrator } = await import(runUrl.href) as {
    readonly normalizeConfig: typeof normalizePropertyConfig;
    readonly orchestrator: typeof propertyOrchestrator;
};
const { defineReporter } = await import(engineUrl.href) as { readonly defineReporter: typeof createReporter; };
const { propertyTrialCounter } = await import(counterUrl.href) as {
    readonly propertyTrialCounter: typeof trialCounter;
};

function propertyCommand(
    cleanup: TestScope['cleanup'],
    paths: readonly [string, ...string[]],
    processModel: 'in-process' | 'supervised-process'
): RunCommand {
    const runtimeStateDir = isolatedRunStateDirectory();
    cleanup(async function removePropertyState() {
        await rm(runtimeStateDir, { recursive: true, force: true });
    });
    return {
        config: {
            ...normalizeConfig({
                runtimeStateDir,
                profiles: {
                    laws: {
                        testFamily: 'property',
                        files: { include: paths },
                        execution: { processModel, scheduling: 'serial' },
                        timeouts: { collectionMilliseconds: 10_000, softMilliseconds: 5000, hardMilliseconds: 10_000 }
                    }
                }
            }),
            reporters: []
        },
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({ profile: 'laws', paths, order: 'plan' })
    };
}

function propertyFixture(name: string): string {
    return `${fixtureDirectory}${name}.test.ts`;
}

const trialFixtures = [
    propertyFixture('property-declaration'),
    propertyFixture('property-targeted'),
    propertyFixture('property-invalid-target')
] as const;
const policyCaseIdSchema = z.object({ file: z.string().nullable() });
const policyWorkIdSchema = z.object({ case: policyCaseIdSchema });
const trialPolicySchema = z.object({ newTrials: z.number() });
const casePolicySchema = z.object({ workId: policyWorkIdSchema, propertyPolicy: trialPolicySchema.nullable() });
const propertyPolicyFacts = z.object({
    execution: z.object({ testFamily: z.literal('property') }),
    coveragePolicy: z.null(),
    cases: z.array(casePolicySchema)
});

const propertyTrialEvidence = defineCompositeAssertion({
    name: 'collected policy and property trial outcomes',
    assert(check, result: RunResult, started: unknown) {
        const facts = propertyPolicyFacts.parse(started);
        const declaredLaw = facts.cases.find(function isDeclaredLaw(entry) {
            return entry.workId.case.file === trialFixtures[0];
        });
        const outcomes = result
            .perTest
            .map(function caseOutcome(entry) {
                return { file: entry.id.file, title: entry.id.title, verdict: entry.verdict };
            })
            .toSorted(function byTitle(left, right) {
                return left.title.localeCompare(right.title);
            });
        const invalid = result.perTest.find(function isInvalidTarget(entry) {
            return entry.id.file === trialFixtures[2];
        });
        return check.group([
            check.equal(declaredLaw?.propertyPolicy?.newTrials, 200),
            check.equal(result.summary.passed, 2),
            check.equal(result.summary.failed, 1),
            check.deepEqual(outcomes, [
                { file: trialFixtures[0], title: 'declared law', verdict: 'pass' },
                { file: trialFixtures[2], title: 'invalid target', verdict: 'fail' },
                { file: trialFixtures[1], title: 'targeted property', verdict: 'pass' }
            ]),
            check.includes(JSON.stringify(invalid), 'property-observation')
        ]);
    }
});

export const testNode = suite('property runner policy', [
    table({
        title: 'executes property trials with the collected policy and reports invalid targets',
        cases: [ 'in-process', 'supervised-process' ] as const,
        caseTitle: String,
        async test(scope) {
            const command = propertyCommand(scope.cleanup, trialFixtures, scope.parameters);
            let start: unknown = null;
            const reporter = defineReporter(function reportPropertyPolicy() {
                return {
                    kind: 'real-time',
                    name: 'property policy',
                    sinks: [ { kind: 'memory' } ],
                    onFinish: null,
                    dispose: null,
                    onEvent(event) {
                        if (event.kind === 'run-start') {
                            start = event.facts;
                        }
                    }
                };
            });
            const result = await orchestrator.run({
                ...command,
                config: { ...command.config, reporters: [ reporter ] }
            });
            scope.assert(propertyTrialEvidence, result, start);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects invalid property settings before execution',
        cases: ([ 'in-process', 'supervised-process' ] as const).flatMap(function processPolicy(processModel) {
            return { processModel };
        }),
        caseTitle({ processModel }) {
            return [ processModel ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel } = scope.parameters;

            await scope.assert.rejects(async function collectInvalidProperty() {
                await orchestrator.resolve(
                    propertyCommand(scope.cleanup, [ propertyFixture('property-invalid-settings') ], processModel)
                );
            }, {
                message: `Invalid property policy for "invalid law": ${
                    schemaIssueMessage([ {
                        origin: 'number',
                        code: 'too_small',
                        minimum: 0,
                        inclusive: false,
                        path: [ 'settings', 'maxWork' ],
                        message: 'Too small: expected number to be >0'
                    } ])
                }`
            });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'applies restricted policy to ordinary cases',
        cases: ([ 'in-process', 'supervised-process' ] as const).flatMap(function processPolicy(processModel) {
            return { processModel };
        }),
        caseTitle({ processModel }) {
            return [ processModel ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel } = scope.parameters;

            const result = await orchestrator.run(
                propertyCommand(scope.cleanup, [ propertyFixture('console-policy') ], processModel)
            );
            scope.assert.equal(result.summary.runtimePolicy, 1);
            scope.assert.true(result.runnerErrors.some(function consoleViolation(error) {
                return error.subtype === 'runtime-policy';
            }));
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects live capture before importing test files',
        cases: ([ 'in-process', 'supervised-process' ] as const).flatMap(function processPolicy(processModel) {
            return { processModel };
        }),
        caseTitle({ processModel }) {
            return [ processModel ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel } = scope.parameters;

            const command = propertyCommand(scope.cleanup, [ propertyFixture('throws-on-import') ], processModel);
            await scope.assert.rejects(async function collectLiveCapture() {
                await orchestrator.resolve({ ...command, request: { ...command.request, capture: 'live' } });
            }, { message: 'Property profiles do not support live capture.' });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects coverage before importing test files',
        cases: ([ 'in-process', 'supervised-process' ] as const).flatMap(function processPolicy(processModel) {
            return { processModel };
        }),
        caseTitle({ processModel }) {
            return [ processModel ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel } = scope.parameters;

            const command = propertyCommand(scope.cleanup, [ propertyFixture('throws-on-import') ], processModel);
            await scope.assert.rejects(async function collectCoverage() {
                await orchestrator.resolve({ ...command, request: { ...command.request, coverage: true } });
            }, { message: 'Coverage can only be requested for microtest profiles.' });
            return scope.assert.collect();
        }
    }),
    test('in-process stops new property inputs after a capability violation', async function (scope) {
        propertyTrialCounter.trials = 0;
        const result = await orchestrator.run(
            propertyCommand(scope.cleanup, [ propertyFixture('property-console-trials') ], 'in-process')
        );
        scope.assert.equal(result.summary.runtimePolicy, 1);
        scope.assert.equal(propertyTrialCounter.trials, 1);
        scope.assert.true(result.runnerErrors.some(function capabilityFailure(error) {
            return error.subtype === 'runtime-policy';
        }));
        return scope.assert.collect();
    }),
    test(
        'supervised property profile blocks filesystem effects with permission attribution',
        async function (scope) {
            const result = await orchestrator.run(
                propertyCommand(scope.cleanup, [ propertyFixture('fs-write-policy') ], 'supervised-process')
            );
            scope.assert.equal(result.summary.runtimePolicy, 1);
            scope.assert.true(result.runnerErrors.some(function permissionDenied(error) {
                return error.subtype === 'permission';
            }));
            return scope.assert.collect();
        }
    ),
    test(
        'supervised property profile attributes process budget exhaustion to the active case',
        async function (scope) {
            const command = propertyCommand(
                scope.cleanup,
                [ propertyFixture('property-heap-pressure') ],
                'supervised-process'
            );
            const profile = command.config.profiles.laws;
            if (profile?.testFamily !== 'property') {
                throw new TypeError('Expected a property profile.');
            }
            const result = await orchestrator.run({
                ...command,
                config: {
                    ...command.config,
                    profiles: {
                        laws: {
                            ...profile,
                            timeouts: { ...profile.timeouts, softMilliseconds: 10_000, hardMilliseconds: 15_000 }
                        }
                    }
                },
                request: {
                    ...command.request,
                    measureProcessUsage: true,
                    processUsageSamplingIntervalMilliseconds: 1,
                    processBudgetOverrides: {
                        activeResourceCount: null,
                        javaScriptEngineHeapBytes: 134_217_728,
                        residentSetBytes: null,
                        residentSetGrowthBytesPerSecond: null
                    }
                }
            });
            scope.assert.equal(result.summary.processExhausted, 1, { message: JSON.stringify(result) });
            scope.assert.equal(result.perTest[0]?.id.title, 'grows heap');
            scope.assert.true(result.runnerErrors.some(function processExhaustion(error) {
                return error.subtype === 'process-exhaustion';
            }));
            return scope.assert.collect();
        }
    ),
    test(
        'supervised property profile aborts a cooperative body at its soft deadline',
        async function (scope) {
            const command = propertyCommand(
                scope.cleanup,
                [ propertyFixture('property-wait-for-abort') ],
                'supervised-process'
            );
            const profile = command.config.profiles.laws;
            if (profile?.testFamily !== 'property') {
                throw new TypeError('Expected a property profile.');
            }
            const result = await orchestrator.run({
                ...command,
                config: {
                    ...command.config,
                    profiles: {
                        laws: {
                            ...profile,
                            timeouts: { ...profile.timeouts, softMilliseconds: 20, hardMilliseconds: 1000 }
                        }
                    }
                }
            });
            scope.assert.equal(result.summary.failed, 1);
            scope.assert.equal(result.summary.crashed, 0);
            scope.assert.includes(JSON.stringify(result.perTest), '"kind":"timeout"');
            return scope.assert.collect();
        }
    ),
    test('supervision retains confirmed property evidence when shrinking hangs', async function (scope) {
        const command = propertyCommand(
            scope.cleanup,
            [ propertyFixture('property-shrink-hang') ],
            'supervised-process'
        );
        const profile = command.config.profiles.laws;
        if (profile?.testFamily !== 'property') {
            throw new TypeError('Expected a property profile.');
        }
        const result = await orchestrator.run({
            ...command,
            config: {
                ...command.config,
                profiles: {
                    laws: {
                        ...profile,
                        timeouts: { ...profile.timeouts, softMilliseconds: 500, hardMilliseconds: 1500 }
                    }
                }
            }
        });
        scope.assert.equal(result.summary.crashed, 1);
        const evidence = result.perTest[0]?.property?.invocations[0];
        scope.assert.equal(evidence?.shrinkStatus, 'interrupted');
        scope.assert.includes(JSON.stringify(evidence), 'original failure before shrinking');
        return scope.assert.collect();
    }),
    table({
        title: 'supervision terminates uncooperative properties',
        cases: [ 'property-generator-hang', 'property-codec-hang' ],
        caseTitle(fixture) {
            return fixture;
        },
        async test(scope) {
            const fixture = scope.parameters;

            const command = propertyCommand(scope.cleanup, [ propertyFixture(fixture) ], 'supervised-process');
            const profile = command.config.profiles.laws;
            if (profile?.testFamily !== 'property') {
                throw new TypeError('Expected property profile.');
            }
            const result = await orchestrator.run({
                ...command,
                config: {
                    ...command.config,
                    profiles: {
                        laws: {
                            ...profile,
                            timeouts: { ...profile.timeouts, softMilliseconds: 100, hardMilliseconds: 300 }
                        }
                    }
                }
            });
            scope.assert.equal(result.summary.crashed, 1);
            scope.assert.equal(result.perTest.length, 1);
            return scope.assert.collect();
        }
    }),
    test('supervised property profile terminates a CPU-bound body', async function (scope) {
        const command = propertyCommand(scope.cleanup, [ propertyFixture('endless-loop') ], 'supervised-process');
        const profile = command.config.profiles.laws;
        if (profile?.testFamily !== 'property') {
            throw new TypeError('Expected a property profile.');
        }
        const result = await orchestrator.run({
            ...command,
            config: {
                ...command.config,
                profiles: {
                    laws: {
                        ...profile,
                        timeouts: { ...profile.timeouts, softMilliseconds: 100, hardMilliseconds: 300 }
                    }
                }
            }
        });
        scope.assert.equal(result.summary.crashed, 1);
        scope.assert.equal(result.perTest.length, 1);
        return scope.assert.collect();
    })
]);
