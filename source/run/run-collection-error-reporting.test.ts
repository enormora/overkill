import { suite, test } from '@overkill-dev/test';

import type { DefinedReporter } from '../engine/reporter.ts';
import { BodyPlacementError } from '../test-backbone/body-placement.ts';
import { createUnitRunOrchestrator } from '../test-support/create-deterministic-run-orchestrator.ts';
import { defineFixedReporter } from '../test-support/reporter-definition.ts';
import { defaultMicrotestProfile, defaultRunConfig, defaultRunRequest } from '../test-support/run-command-factory.ts';

import type { NormalizedConfig, RunCommand, RunRequest } from '../packages/run/run.entry-point.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { createResultFromResolutionError, reportCollectionErrorResult } from './run-collection-error-result.ts';
import { RunCollectionError } from './run-errors.ts';

type RunCommandParts = {
    readonly config: NormalizedConfig;
    readonly cwd: string;
    readonly engine: RunCommand['engine'];
    readonly request: RunRequest;
};

type ReporterLifecycleRecorder = {
    readonly entries: () => readonly string[];
    readonly reporter: DefinedReporter;
};

const throwsOnImportFixturePath = 'source/integration-tests/runtime/fixtures/throws-on-import.test.ts';
const emptySuiteFixturePath = 'source/integration-tests/runtime/fixtures/empty-suite.test.ts';
const defaultRequest = defaultRunRequest();
const supervisedCollectionConfig = defaultRunConfig({
    profiles: {
        microtest: defaultMicrotestProfile({
            timeouts: { collectionMilliseconds: 5000 }
        })
    }
});
const directCollectionError = new RunCollectionError(
    'Direct collection failed.',
    { cause: new Error('direct cause') },
    'loader'
);

function createRunCommand(overrides: RunCommandParts): RunCommand {
    return {
        config: overrides.config,
        cwd: overrides.cwd,
        engine: overrides.engine,
        request: overrides.request
    };
}

function createReporterLifecycleRecorder(): ReporterLifecycleRecorder {
    const entries: string[] = [];

    return {
        entries() {
            return entries;
        },
        reporter: defineFixedReporter({
            dispose() {
                entries.push('dispose');
            },
            kind: 'real-time',
            name: 'lifecycle-recorder',
            onEvent(event) {
                entries.push(`event:${event.kind}`);
            },
            onFinish({ result }) {
                entries.push(`finish:${result.runnerErrors[0]?.message ?? 'none'}`);
            },
            sinks: [ { kind: 'memory' } ]
        })
    };
}

function createTerminalFinishReporter(): DefinedReporter {
    return defineFixedReporter({
        dispose: null,
        kind: 'real-time',
        name: 'terminal-finish',
        onEvent() {
            return undefined;
        },
        onFinish() {
            return undefined;
        },
        sinks: [ { kind: 'stderr-raw' } ]
    });
}

function createFakeCollectionResultCommand(): RunCommand {
    return createRunCommand({
        config: defaultRunConfig(),
        cwd: '/project',
        engine: { kind: 'default' },
        request: defaultRequest
    });
}

function createFakeDependencies(
    delivery: Awaited<ReturnType<RunOrchestratorDependencies['reporterDispatcher']['createDelivery']>>
): RunOrchestratorDependencies {
    const reporterDispatcher: RunOrchestratorDependencies['reporterDispatcher'] = {
        async createDelivery() {
            return delivery;
        },
        async trackRunnerErrorDelivery<Result>(work: () => Promise<Result>) {
            return {
                deliveredRunnerErrors: [],
                result: await work(),
                undeliveredRunnerErrors: []
            };
        }
    };

    return {
        reporterDispatcher
    } as unknown as RunOrchestratorDependencies;
}

export const testNode = suite('Run collection error reporting', [
    test('explains why a test cannot run where its runtimes place it', function (scope) {
        const failure = new BodyPlacementError('Two runtimes place one body.', { cause: null });
        const { message } = RunCollectionError.fromPlan(failure, 'Failed to collect tests.');
        scope.assert.equal(message, 'Two runtimes place one body.');
        return scope.assert.collect();
    }),
    test('orchestrator.run() returns collection failures as runner errors', async function (scope) {
        const runOrchestrator = createUnitRunOrchestrator();
        const importFailureResult = await runOrchestrator.run(createRunCommand({
            config: supervisedCollectionConfig,
            cwd: '/project',
            engine: { kind: 'default' },
            request: {
                ...defaultRequest,
                paths: [ throwsOnImportFixturePath ]
            }
        }));
        const collectionFailureResult = await runOrchestrator.run(createRunCommand({
            config: supervisedCollectionConfig,
            cwd: '/project',
            engine: { kind: 'default' },
            request: {
                ...defaultRequest,
                paths: [ emptySuiteFixturePath ]
            }
        }));

        scope.assert.deepEqual(importFailureResult.summary, {
            crashed: 0,
            defined: 0,
            discovered: 0,
            failed: 0,
            inconclusive: 0,
            passed: 0,
            planned: 0,
            processExhausted: 0,
            runtimePolicy: 0,
            skipped: 0
        });
        scope.assert.deepEqual(
            importFailureResult.runnerErrors.map(function toRunnerError(error) {
                return {
                    attributedTo: error.attributedTo,
                    message: error.message,
                    subtype: error.subtype
                };
            }),
            [
                {
                    attributedTo: null,
                    message: `Failed to load test module: ${throwsOnImportFixturePath}`,
                    subtype: 'loader'
                }
            ]
        );
        scope.assert.deepEqual(
            collectionFailureResult.runnerErrors.map(function toMessage(error) {
                return error.message;
            }),
            [ 'Failed to collect tests from run inputs.' ]
        );

        return scope.assert.collect();
    }),
    test('orchestrator.run() reports collection failures before disposal', async function (scope) {
        const lifecycle = createReporterLifecycleRecorder();
        const runOrchestrator = createUnitRunOrchestrator();
        const result = await runOrchestrator.run(createRunCommand({
            config: defaultRunConfig({
                profiles: supervisedCollectionConfig.profiles,
                reporters: [ lifecycle.reporter ]
            }),
            cwd: '/project',
            engine: { kind: 'default' },
            request: {
                ...defaultRequest,
                paths: [ throwsOnImportFixturePath ]
            }
        }));

        scope.assert.deepEqual(lifecycle.entries(), [
            'event:runner-error',
            'event:run-end',
            `finish:Failed to load test module: ${throwsOnImportFixturePath}`,
            'dispose'
        ]);
        scope.assert.equal(
            result.runnerErrors[0]?.message,
            `Failed to load test module: ${throwsOnImportFixturePath}`
        );

        return scope.assert.collect();
    }),
    test(
        'orchestrator.runWithReporterDelivery() tracks terminal collection-error delivery',
        async function (scope) {
            const runOrchestrator = createUnitRunOrchestrator();
            const terminalFinishReporter = createTerminalFinishReporter();
            const result = await runOrchestrator.runWithReporterDelivery(createRunCommand({
                config: defaultRunConfig({
                    profiles: supervisedCollectionConfig.profiles,
                    reporters: [ terminalFinishReporter ]
                }),
                cwd: '/project',
                engine: { kind: 'default' },
                request: {
                    ...defaultRequest,
                    paths: [ throwsOnImportFixturePath ]
                }
            }));

            scope.assert.equal(result.deliveredRunnerErrors[0], result.result.runnerErrors[0]);
            scope.assert.equal(
                result.deliveredRunnerErrors[0]?.message,
                `Failed to load test module: ${throwsOnImportFixturePath}`
            );

            return scope.assert.collect();
        }
    ),
    test('createResultFromResolutionError() rethrows non-collection errors', async function (scope) {
        const error = new Error('not collection');

        await scope.assert.rejects(async function createResult() {
            createResultFromResolutionError(error, null);
        }, { message: 'not collection' });

        return scope.assert.collect();
    }),
    test('reportCollectionErrorResult() appends reporter delivery errors', async function (scope) {
        const result = createResultFromResolutionError(directCollectionError, null);
        const reported = await reportCollectionErrorResult(
            createFakeCollectionResultCommand(),
            createFakeDependencies({
                async disposeReporters() {
                    return [
                        {
                            attributedToAttempt: null,
                            attributedTo: null,
                            cause: null,
                            diagnostics: [],
                            message: 'dispose failed',
                            subtype: 'reporter'
                        }
                    ];
                },
                async reportEvent(event) {
                    return event.kind === 'runner-error'
                        ? [
                            {
                                attributedToAttempt: null,
                                attributedTo: null,
                                cause: null,
                                diagnostics: [],
                                message: 'runner error notification failed',
                                subtype: 'reporter'
                            }
                        ]
                        : [];
                },
                async reportResult() {
                    return [
                        {
                            attributedToAttempt: null,
                            attributedTo: null,
                            cause: null,
                            diagnostics: [],
                            message: 'final reporter failed',
                            subtype: 'reporter'
                        }
                    ];
                }
            }),
            result,
            { timing: null, benchmarkHost: null }
        );

        scope.assert.deepEqual(
            reported.runnerErrors.map(function toMessage(error) {
                return error.message;
            }),
            [
                'Direct collection failed: direct cause',
                'runner error notification failed',
                'final reporter failed',
                'dispose failed'
            ]
        );

        return scope.assert.collect();
    }),
    test(
        'reportCollectionErrorResult() aggregates cleanup errors after delivery failure',
        async function (scope) {
            const result = createResultFromResolutionError(directCollectionError, null);

            await scope.assert.rejects(async function reportCollectionResult() {
                await reportCollectionErrorResult(
                    createFakeCollectionResultCommand(),
                    createFakeDependencies({
                        async disposeReporters() {
                            return [
                                {
                                    attributedToAttempt: null,
                                    attributedTo: null,
                                    cause: null,
                                    diagnostics: [],
                                    message: 'cleanup failed',
                                    subtype: 'reporter'
                                }
                            ];
                        },
                        async reportEvent() {
                            throw new Error('delivery failed');
                        },
                        async reportResult() {
                            return [];
                        }
                    }),
                    result,
                    { timing: null, benchmarkHost: null }
                );
            }, { message: 'Execution failed and reporter cleanup failed.' });

            return scope.assert.collect();
        }
    )
]);
