import type { ResourceProjectionPayload, ResourceScope } from '../resources/resources.ts';
import type { ResourceWrapperStep } from '../resources/resource-lifecycle-composition.ts';
import { runWithManagedLifecycle } from '../resources/managed-resource-lifecycle.ts';
import { acquireManagedComposedResources, acquireManagedResourceScopes } from './managed-resource-composition.ts';
import { managedResourceErrorMessage } from './managed-resource-error.ts';
import {
    finalizeManagedChecks,
    prepareManagedResources,
    closeManagedFailureStreams,
    disposeAllManagedResources,
    completeManagedBoundaries,
    disposeBoundary,
    disposeCompletedBoundaries,
    freshDisposalSignal
} from './resource-lifecycle-disposal.ts';
import type { TestRuntimePolicy, TestPlanCase } from './run-engine-primitives.ts';
import {
    prepareOwnedAttempt,
    currentAttachmentExecution,
    runWithLifecycleCase,
    type ManagedLifecycleState,
    type ManagedRunnerError
} from './resource-lifecycle-state.ts';
import {
    caseResourceBoundaryKeys,
    resourceLifecycleBoundaryUseCounts,
    resourceScopes,
    type ResourceBoundaryUseCount
} from './resource-lifecycle-boundaries.ts';
import {
    createManagedStores,
    resourceProjectionRecordsFromStores,
    type ManagedLifecycleStores,
    type ManagedResourceLifecycleTiming as SessionResourceLifecycleTiming
} from './resource-lifecycle-session-acquirer.ts';

type WorkId = TestPlanCase['workId'];
type AttemptId = Parameters<TestRuntimePolicy['prepareAttempt']>[1];

export type ManagedResourceLifecycleTiming = SessionResourceLifecycleTiming;

export type ResourceLifecycleSession = {
    readonly updateProjectedResources: (records: ResourceProjectionRecords) => void;
    readonly prepareAttempt: (work: WorkId, attempt: AttemptId) => Promise<readonly ManagedRunnerError[]>;
    readonly completeBoundaries: (boundaryKeys: readonly string[]) => Promise<readonly ManagedRunnerError[]>;
    readonly disposeAll: (signal: AbortSignal) => Promise<readonly ManagedRunnerError[]>;
    readonly projectionRecords: () => ResourceProjectionRecords;
    readonly runtimePolicy: TestRuntimePolicy;
};

type ResourceProjectionRecord = {
    readonly boundaryKey: string;
    readonly payload: ResourceProjectionPayload;
};

type ResourceProjectionRecords = {
    readonly resources: readonly ResourceProjectionRecord[];
};

export type ResourceLifecycleOptions = {
    readonly testCases: readonly TestPlanCase[];
    readonly boundaryUseCounts: readonly ResourceBoundaryUseCount[];
    readonly caseDisposalScopes: ReadonlySet<ResourceScope>;
    readonly projectedResources: ResourceProjectionRecords;
    readonly timing: ManagedResourceLifecycleTiming;
};

type ManagedLifecycleStateCreation = {
    readonly updateProjectedResources: (records: ResourceProjectionRecords) => void;
    readonly lifecycle: ManagedLifecycleState;
    readonly stores: ManagedLifecycleStores;
};

export type ResourceLifecycleScopesRequest = {
    readonly boundaryKeys: ReadonlySet<string>;
    readonly options: ResourceLifecycleOptions;
    readonly scopes: ReadonlySet<string>;
    readonly signal: AbortSignal;
    readonly stepsForCase: (testCase: TestPlanCase) => readonly ResourceWrapperStep[];
    readonly testCases: readonly TestPlanCase[];
};

type ResourceWrapperAction = ResourceWrapperStep | {
    readonly kind: 'scope';
};

const composedResourceBodyBrand = Symbol.for('@overkill-dev/test/ComposedResourceBody');

function isComposedResourceBody(value: unknown): value is {
    readonly [composedResourceBodyBrand]: {
        readonly actions: readonly ResourceWrapperAction[];
    };
} {
    return (typeof value === 'function' || typeof value === 'object' && value !== null) &&
        Object.hasOwn(value, composedResourceBodyBrand);
}

export function collectResourceWrapperSteps(testCase: TestPlanCase): readonly ResourceWrapperStep[] {
    if (testCase.execution.kind !== 'body') {
        return [];
    }

    const body = testCase.execution.bodyMode === 'benchmark'
        ? testCase.execution.resourceBody
        : testCase.execution.body;
    if (!isComposedResourceBody(body)) {
        return [];
    }

    return body[composedResourceBodyBrand].actions.flatMap(function toStep(action) {
        return action.kind === 'resources' || action.kind === 'runtime' ? [ action ] : [];
    });
}

function defaultLifecycleOptions(
    testCases: readonly TestPlanCase[],
    timing: ManagedResourceLifecycleTiming
): ResourceLifecycleOptions {
    return {
        testCases,
        boundaryUseCounts: resourceLifecycleBoundaryUseCounts(testCases),
        caseDisposalScopes: new Set(resourceScopes),
        projectedResources: { resources: [] },
        timing
    };
}

async function disposeCaseResources(
    stores: ManagedLifecycleStores,
    options: ResourceLifecycleOptions,
    testCase: TestPlanCase
): Promise<void> {
    const boundaries = caseResourceBoundaryKeys(testCase, new Set<ResourceScope>([ 'per-case' ])).toReversed();
    for (const boundary of boundaries) {
        try {
            await disposeBoundary(stores, boundary, {
                signal: freshDisposalSignal(),
                timing: options.timing,
                testCases: options.testCases
            });
        } catch (error: unknown) {
            const message = managedResourceErrorMessage('Resource disposal failed', error);
            stores.recordCaseError(testCase, message, error);
        }
    }
}

function createManagedLifecycleState(options: ResourceLifecycleOptions): ManagedLifecycleStateCreation {
    const stores = createManagedStores(options);
    let currentOptions = options;
    const context = {
        get options() {
            return currentOptions;
        },
        stores
    };

    return {
        updateProjectedResources(records) {
            const byBoundary = new Map(
                [ ...currentOptions.projectedResources.resources, ...records.resources ].map(
                    function projection(record) {
                        return [ record.boundaryKey, record ];
                    }
                )
            );
            currentOptions = { ...currentOptions, projectedResources: { resources: Array.from(byBoundary.values()) } };
        },
        stores,
        lifecycle: {
            resourceChecks: stores.checks,
            resourceVersions: stores.resourceVersions,
            async prepareAttempt(testCase, attempt) {
                await prepareManagedResources(stores, testCase, attempt);
            },
            async acquireComposedResources(steps, signal, messages) {
                return await acquireManagedComposedResources({ ...context, messages, signal, steps });
            },
            async acquireResourceScopes(request) {
                await acquireManagedResourceScopes({ ...context, ...request });
            },
            async disposeAll(signal) {
                return await disposeAllManagedResources(stores, signal, options.timing, options.testCases);
            },
            async completeCase(testCase, attempt) {
                await runWithLifecycleCase(testCase, attempt, async function completeLogicalCase() {
                    await disposeCompletedBoundaries(stores, options, testCase);
                });
            },
            async runAttempt(testCase, attempt, run) {
                try {
                    return await runWithLifecycleCase(testCase, attempt, run);
                } finally {
                    await runWithLifecycleCase(testCase, attempt, async function disposeAttemptResources() {
                        await disposeCaseResources(stores, options, testCase);
                        await finalizeManagedChecks(stores, testCase, attempt);
                        await closeManagedFailureStreams(stores, testCase, attempt);
                    });
                }
            },
            takeAttemptErrors(testCase, attempt) {
                return stores.takeAttemptErrors(testCase, attempt);
            },
            takePendingRunErrors() {
                return stores.takePendingRunErrors();
            },
            takeRunErrors() {
                return stores.takeRunErrors();
            }
        }
    };
}

function createRuntimePolicyFromLifecycle(lifecycle: ManagedLifecycleState): TestRuntimePolicy {
    return {
        resourceChecks: lifecycle.resourceChecks,
        resourceVersions: lifecycle.resourceVersions,
        async prepareAttempt(testCase, attempt) {
            await lifecycle.prepareAttempt(testCase, attempt);
        },
        async completeCase(testCase, attempt) {
            const attachments = currentAttachmentExecution();
            const complete = async function completeOwnedCase(): Promise<void> {
                await lifecycle.completeCase(testCase, attempt);
            };
            await (attachments === null ? complete() : attachments.runAttempt(testCase.workId, attempt, complete));
        },
        async runAttempt<Value>(
            testCase: TestPlanCase,
            attempt: Parameters<ManagedLifecycleState['completeCase']>[1],
            run: () => Promise<Value>
        ): Promise<Value> {
            return await runWithManagedLifecycle(lifecycle, async function runWithResourceLifecycle() {
                const attachments = currentAttachmentExecution();
                const execute = async function executeOwnedAttempt(): Promise<Value> {
                    return await lifecycle.runAttempt(testCase, attempt, run);
                };
                return await (attachments === null
                    ? execute()
                    : attachments.runAttempt(testCase.workId, attempt, execute));
            });
        },
        async runLoad<Value>(run: () => Promise<Value>): Promise<Value> {
            return await run();
        },
        takeAttemptErrors(testCase, attempt) {
            return [
                ...lifecycle.takeAttemptErrors(testCase, attempt),
                ...currentAttachmentExecution()?.takeErrors({ kind: 'case', work: testCase.workId, attempt }) ?? []
            ];
        },
        takePendingRunErrors() {
            return [
                ...lifecycle.takePendingRunErrors(),
                ...currentAttachmentExecution()?.takeErrors({ kind: 'run' }) ?? []
            ];
        },
        takeRunErrors() {
            return [ ...lifecycle.takeRunErrors(), ...currentAttachmentExecution()?.takeErrors({ kind: 'run' }) ?? [] ];
        }
    };
}

export function createResourceLifecycleRuntimePolicy(
    testCases: readonly TestPlanCase[],
    timing: ManagedResourceLifecycleTiming
): TestRuntimePolicy {
    const { lifecycle } = createManagedLifecycleState(defaultLifecycleOptions(testCases, timing));

    return createRuntimePolicyFromLifecycle(lifecycle);
}

export function createResourceLifecycleSession(options: ResourceLifecycleOptions): ResourceLifecycleSession {
    const { lifecycle, stores, updateProjectedResources } = createManagedLifecycleState(options);

    return {
        updateProjectedResources,
        async prepareAttempt(work, attempt) {
            return await prepareOwnedAttempt(lifecycle, options.testCases, work, attempt);
        },
        async completeBoundaries(boundaryKeys) {
            return await completeManagedBoundaries(stores, boundaryKeys, options.timing, options.testCases);
        },
        async disposeAll(signal) {
            return await lifecycle.disposeAll(signal);
        },
        projectionRecords() {
            return resourceProjectionRecordsFromStores(stores);
        },
        runtimePolicy: createRuntimePolicyFromLifecycle(lifecycle)
    };
}

async function rollbackResourceAcquisition(lifecycle: ManagedLifecycleState, error: unknown): Promise<never> {
    const cleanupErrors = await lifecycle.disposeAll(freshDisposalSignal());
    if (cleanupErrors.length > 0) {
        const causes = [
            error,
            ...cleanupErrors.map(function cleanupCause(cleanup) {
                return cleanup.cause;
            })
        ];
        const details = causes.map(function describeCause(cause) {
            return cause instanceof Error ? cause.message : String(cause);
        });
        throw new AggregateError(causes, `Resource acquisition and cleanup failed: ${details.join(', ')}`, {
            cause: error
        });
    }
    throw error;
}

export async function acquireResourceLifecycleScopes(
    request: ResourceLifecycleScopesRequest
): Promise<ResourceLifecycleSession> {
    const { lifecycle, stores, updateProjectedResources } = createManagedLifecycleState(request.options);

    async function acquireSelectedScopes(): Promise<void> {
        for (const testCase of request.testCases) {
            await lifecycle.acquireResourceScopes({
                boundaryKeys: request.boundaryKeys,
                scopes: request.scopes,
                signal: request.signal,
                steps: request.stepsForCase(testCase),
                testCase
            });
        }
    }

    try {
        await runWithManagedLifecycle(lifecycle, acquireSelectedScopes);
    } catch (error: unknown) {
        return await rollbackResourceAcquisition(lifecycle, error);
    }

    return {
        updateProjectedResources,
        async prepareAttempt(work, attempt) {
            return await prepareOwnedAttempt(lifecycle, request.testCases, work, attempt);
        },
        async completeBoundaries(boundaryKeys) {
            return await completeManagedBoundaries(stores, boundaryKeys, request.options.timing, request.testCases);
        },
        async disposeAll(disposalSignal) {
            return await lifecycle.disposeAll(disposalSignal);
        },
        projectionRecords() {
            return resourceProjectionRecordsFromStores(stores);
        },
        runtimePolicy: createRuntimePolicyFromLifecycle(lifecycle)
    };
}
