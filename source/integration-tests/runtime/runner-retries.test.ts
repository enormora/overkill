import {
    type CompositeAssertionReturn,
    type CompositeCheckBuilder,
    defineCompositeAssertion
} from '@overkill-dev/test/assert';

import { table, suite } from '@overkill-dev/test';
import { executionTitle } from '../../test-support/execution-profile-title.ts';

import type {
    defineReporter as defineSdkReporter,
    ReporterEvent,
    DefinedReporter,
    RunResult
} from '../../packages/engine/engine.entry-point.ts';
import type { RunOrchestrator } from '../../packages/run/run.entry-point.ts';

import type { RunCommand } from '../../run/run-types.ts';
import type { IntegrationExecution, TimeoutPolicy } from '../../config/types.ts';
import type { RetryArtifactPolicy } from '../../config/execution.ts';
import {
    isolatedRunStateDirectory,
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest
} from '../../test-support/run-command-factory.ts';

import { integrationFixturePath, integrationSdkEntryPoint } from '../../test-support/integration-sdk-build.ts';

const engineSdk = integrationSdkEntryPoint('engine/engine.entry-point');
const runSdk = integrationSdkEntryPoint('run/run.entry-point');
const { defineReporter } = await import(engineSdk.href) as { readonly defineReporter: typeof defineSdkReporter; };
const { orchestrator } = await import(runSdk.href) as { readonly orchestrator: RunOrchestrator; };

type RetryFixture = { readonly path: string; readonly timeouts: TimeoutPolicy | null; };

function retryFixturePath(name: string): string {
    return integrationFixturePath(`source/integration-tests/runtime/fixtures/${name}.test.ts`);
}
const fixture: RetryFixture = {
    path: retryFixturePath('retry-policy'),
    timeouts: null
};
const hardTimeoutFixture: RetryFixture = {
    path: retryFixturePath('retry-hard-timeout'),
    timeouts: { collectionMilliseconds: 5000, softMilliseconds: 2000, hardMilliseconds: 3000 }
};

const workerExecution: IntegrationExecution = {
    assignmentPolicy: 'case-count-balanced',
    dispatchPolicy: 'dynamic-lease',
    hedging: { mode: 'off' },
    hostProcess: { kind: 'direct' },
    maxConcurrency: 1,
    maxWorkers: 1,
    processModel: 'worker-pool',
    scheduling: 'serial',
    workDistribution: { mode: 'case' },
    workerLifecycle: 'reuse'
};
const executions: readonly IntegrationExecution[] = [
    { maxConcurrency: 1, processModel: 'supervised-process', scheduling: 'serial' },
    workerExecution,
    { ...workerExecution, hostProcess: { kind: 'child', nodeArguments: [] } },
    { ...workerExecution, workerLifecycle: 'fresh-worker-per-unit' },
    { ...workerExecution, dispatchPolicy: 'static-assignment', scheduling: 'concurrent' }
];

const artifactPolicies: readonly RetryArtifactPolicy[] = [ 'first-failure-and-final', 'last-failure-and-final', 'all' ];
const retainedAttemptIndexes: Readonly<Record<RetryArtifactPolicy, readonly number[]>> = {
    'first-failure-and-final': [ 0, 2 ],
    'last-failure-and-final': [ 1, 2 ],
    all: [ 0, 1, 2 ]
};

function eventReporter(record: (event: ReporterEvent) => void): DefinedReporter {
    return defineReporter(function () {
        return {
            dispose: null,
            kind: 'real-time',
            name: 'retry-events',
            sinks: [ { kind: 'memory' } ],
            onFinish: null,
            onEvent: record
        };
    });
}

function retryCommand(
    execution: IntegrationExecution,
    reporter: DefinedReporter,
    artifacts: RetryArtifactPolicy,
    selectedFixture: RetryFixture
): RunCommand {
    const profile = {
        ...defaultIntegrationProfile({
            execution,
            files: { include: [ selectedFixture.path ], exclude: [] },
            timeouts: {
                ...selectedFixture.timeouts,
                collectionMilliseconds: 30_000
            }
        }),
        retries: { maxAttempts: 3, artifacts }
    };
    return {
        config: defaultRunConfig({
            profiles: { integration: profile },
            reporters: [ reporter ],
            runtimeStateDir: isolatedRunStateDirectory()
        }),
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({
            profile: 'integration',
            paths: [ selectedFixture.path ],
            order: 'lexical',
            workers: execution.processModel === 'worker-pool' ? 1 : null
        })
    };
}

const assertRecoveredHistory = defineCompositeAssertion({
    name: 'recovered history',
    assert(check, result: RunResult) {
        const initialChecks = check.group([
            check.annotated(JSON.stringify(result.runnerErrors)).equal(result.status, 'passed'),
            check.equal(result.summary.passed, 1),
            check.equal(result.summary.failed, 0),
            check.equal(result.perTest.length, 1)
        ]);
        const first = result.perTest[0];
        if (first === undefined) {
            return check.group([ initialChecks, check.defined(first) ]);
        }

        if (first.retried === null) {
            return check.group([ initialChecks, check.defined(first.retried) ]);
        }
        return check.group([
            initialChecks,
            check.defined(first.retried),
            check.deepEqual(first.retried, { attempts: 3, finalVerdict: 'pass' }),
            check.deepEqual(
                first.attempts.map(function attempt(attemptResult) {
                    return [ attemptResult.attempt.index, attemptResult.verdict ];
                }),
                [ [ 0, 'fail' ], [ 1, 'fail' ], [ 2, 'pass' ] ]
            )
        ]);
    }
});

type RetryEvidence = readonly [number, string];

function retainedRetryEvidence(result: RunResult): readonly RetryEvidence[] {
    return result
        .artifacts
        .flatMap(function retryEvidence(artifact) {
            if (artifact.id.attempt === null || artifact.payload.kind !== 'runtime-attachment') {
                return [];
            }
            const { content, name } = artifact.payload;
            const isNotTextContentKind = content.kind !== 'text';
            if (isNotTextContentKind || name !== 'retry-evidence') {
                return [];
            }
            return [ [ artifact.id.attempt.index, content.text ] as const ];
        })
        .toSorted(function attemptOrder(first, second) {
            return first[0] - second[0];
        });
}

const assertRetryEvidence = defineCompositeAssertion({
    name: 'retry evidence',
    assert(check, result: RunResult, events: readonly ReporterEvent[], policy: RetryArtifactPolicy) {
        return check.group([
            check.deepEqual(
                retainedRetryEvidence(result),
                retainedAttemptIndexes[policy].map(function expectedEvidence(index) {
                    return [ index, `retry evidence ${index + 1}` ] as const;
                })
            ),
            check.deepEqual(
                events
                    .filter(function ended(event) {
                        return event.kind === 'test-end';
                    })
                    .map(function completion(event) {
                        return [ event.attempt, event.completion ];
                    }),
                [ [ 0, 'retry' ], [ 1, 'retry' ], [ 2, 'final' ] ]
            )
        ]);
    }
});

const assertRetryPolicy = defineCompositeAssertion({
    name: 'run starts with the frozen retry policy',
    assert(check, events: readonly ReporterEvent[], policy: RetryArtifactPolicy) {
        const started = events.find(function runStarted(event) {
            return event.kind === 'run-start';
        });
        const execution = started?.facts.execution;
        const hasExecutionFacts = typeof execution === 'object' && execution !== null;
        const hasRetryPolicy = hasExecutionFacts && Object.hasOwn(execution, 'retries');
        const retries: unknown = hasRetryPolicy ? Reflect.get(execution, 'retries') : undefined;
        return check.group([
            check.deepEqual(retries, { maxAttempts: 3, artifacts: policy }),
            check.true(Object.isFrozen(retries))
        ]);
    }
});

const hardTimeoutAttributionChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    result: RunResult
): CompositeAssertionReturn<'assert'> {
    const error = result.runnerErrors.find(function crash(candidate) {
        return candidate.subtype === 'crash';
    });
    if (error === undefined) {
        return check.defined(error);
    }
    return check.group([ check.equal(error.attributedToAttempt?.index, 1) ]);
};

const assertHardTimeoutEvidence = defineCompositeAssertion({
    name: 'hard timeout evidence',
    assert(check, result: RunResult) {
        const first = result.perTest[0];
        if (first === undefined) {
            return check.defined(first);
        }

        if (first.retried === null) {
            return check.group([ check.defined(first.retried) ]);
        }
        return check.group([
            check.defined(first.retried),
            check.equal(result.status, 'failed'),
            check.equal(result.summary.crashed, 1),
            check.deepEqual(first.retried, { attempts: 2, finalVerdict: 'crashed' }),
            check.deepEqual(
                first.attempts.map(function attempt(attemptResult) {
                    return [ attemptResult.attempt.index, attemptResult.verdict ];
                }),
                [ [ 0, 'fail' ], [ 1, 'crashed' ] ]
            ),
            check.deepEqual(retainedRetryEvidence(result), [ [ 0, 'retry evidence 1' ], [ 1, 'retry evidence 2' ] ]),
            hardTimeoutAttributionChecks(check.annotated('hard timeout attribution'), result)
        ]);
    }
});

function isWorkerCrash(artifact: RunResult['artifacts'][number]): boolean {
    return artifact.payload.kind === 'worker-crash';
}

const assertHardTimeoutEvent = defineCompositeAssertion({
    name: 'hard timeout event',
    assert(check, result: RunResult, events: readonly ReporterEvent[]) {
        const completedEvent = events
            .filter(function caseFinished(event) {
                return event.kind === 'test-end';
            })
            .find(function finalAttempt(event) {
                return event.completion === 'final';
            });
        if (completedEvent === undefined) {
            return check.defined(completedEvent);
        }
        const artifacts = result.artifacts.filter(isWorkerCrash);
        return check.group([
            check.equal(artifacts.length, 1),
            check.equal(completedEvent.verdict, 'crashed'),
            check.deepEqual(completedEvent.artifacts.filter(isWorkerCrash), artifacts),
            check.equal(completedEvent.durationMicroseconds, result.perTest[0]?.attempts.at(-1)?.durationMicroseconds)
        ]);
    }
});

export const testNode = suite('Runner retries', [
    table({
        title: 'keeps a late diagnostic after the originating worker assignment completes',
        cases: [ workerExecution, { ...workerExecution, hostProcess: { kind: 'child', nodeArguments: [] } } ],
        caseTitle: executionTitle,
        async test(scope) {
            const events: ReporterEvent[] = [];
            const result = await orchestrator.run(retryCommand(
                scope.parameters,
                eventReporter(function recordEvent(event) {
                    events.push(event);
                }),
                'all',
                { path: retryFixturePath('worker-late-assertion'), timeouts: null }
            ));

            scope.assert.equal(result.status, 'failed');
            scope.assert.deepEqual(
                result.perTest.map(function caseVerdict(testResult) {
                    return testResult.verdict;
                }),
                [ 'pass', 'pass' ]
            );
            scope.assert.length(result.runnerErrors, 1);
            scope.assert.partialDeepEqual<unknown, unknown>(result.runnerErrors[0], {
                cause: {
                    kind: 'late-assertion-activity',
                    origin: { attempt: { index: 0 }, work: result.perTest[0]?.workId }
                }
            });
            scope.assert.length(
                events.filter(function runnerError(event) {
                    return event.kind === 'runner-error';
                }),
                1
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'keeps a late assertion on the original retry attempt',
        cases: executions,
        caseTitle: executionTitle,
        async test(scope) {
            const events: ReporterEvent[] = [];
            const result = await orchestrator.run(retryCommand(
                scope.parameters,
                eventReporter(function recordEvent(event) {
                    events.push(event);
                }),
                'all',
                { path: retryFixturePath('retry-late-assertion'), timeouts: null }
            ));

            scope.assert.equal(result.status, 'failed');
            scope.assert.deepEqual(
                result.perTest[0]?.attempts.map(function attemptVerdict(attempt) {
                    return attempt.verdict;
                }) ?? [],
                [
                    'fail',
                    'pass'
                ]
            );
            scope.assert.equal(result.perTest[0]?.verdict, 'pass');
            scope.assert.length(result.runnerErrors, 1);
            scope.assert.partialDeepEqual<unknown, unknown>(result.runnerErrors[0], {
                cause: {
                    kind: 'late-assertion-activity',
                    origin: { attempt: { index: 0 }, work: result.perTest[0]?.workId }
                }
            });
            scope.assert.length(
                events.filter(function runnerError(event) {
                    return event.kind === 'runner-error';
                }),
                1
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'retries across execution envelopes',
        cases: executions.flatMap(function retryExecution(execution, index) {
            return artifactPolicies.map(function artifactRetention(policy) {
                return { execution, index, policy };
            });
        }),
        caseTitle({ execution, policy }) {
            return [ executionTitle(execution), policy ].join(', ');
        },
        async test(scope) {
            const events: ReporterEvent[] = [];
            const reporter = eventReporter(function recordEvent(event) {
                events.push(event);
            });
            const command = retryCommand(scope.parameters.execution, reporter, scope.parameters.policy, fixture);
            const result = await orchestrator.run(command);
            scope.assert(assertRetryPolicy, events, scope.parameters.policy);
            scope.assert(assertRecoveredHistory, result);
            scope.assert(assertRetryEvidence, result, events, scope.parameters.policy);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'preserves retry evidence after hard timeouts',
        cases: executions.slice(0, 2),
        caseTitle(execution) {
            return execution.processModel;
        },
        async test(scope) {
            const execution = scope.parameters;

            const events: ReporterEvent[] = [];
            const reporter = eventReporter(function recordEvent(event) {
                events.push(event);
            });
            const result = await orchestrator.run(
                retryCommand(execution, reporter, 'first-failure-and-final', hardTimeoutFixture)
            );
            scope.assert(assertHardTimeoutEvidence, result);
            scope.assert(assertHardTimeoutEvent, result, events);
            return scope.assert.collect();
        }
    })
]);
