import { createManagedResourceCheckSession, type ResourceCheckSession } from '../resources/resource-checks.ts';
import { workIdentityKey, type AttemptId, type WorkId } from '../test-backbone/identity.ts';
import type {
    AnyResourceDefinition,
    ResourceContext,
    ResourceSessionContract,
    ResourceProjectionPayload,
    RuntimeResourceMap as ResourceMap
} from '../resources/resources.ts';
import {
    exposeResourceHandle,
    sourceResourceDefinition
} from '../resources/resource-scenario-binding.ts';
import { resourceWrapperLifecycleError, resourceWrapperErrorFromUnknown } from '../resources/resource-wrapper-error.ts';
import {
    acquireManagedResourceHandle,
    acquireOwnedResource,
    type ResourceHandleRequest
} from './resource-handle-acquisition.ts';
import {
    replayAcquiredResource,
    replayOwnerDefinition,
    resourceReplayError,
    resourceReplayWitness
} from './replay-resource.ts';
import {
    caseResourceBoundaryKeys,
    boundaryFor,
    initialBoundaryUseCountsFromRecords,
    type LifecycleBoundary
} from './resource-lifecycle-boundaries.ts';
import {
    deserializeProjectedHandle,
    projectedHandle,
    serializeProjectedHandle,
    type ResourceProjectionRecords
} from './resource-lifecycle-projection.ts';
import {
    currentLifecycleAttempt,
    currentAttachmentExecution,
    type ManagedLifecycleState,
    type ManagedRunnerError
} from './resource-lifecycle-state.ts';

type TestPlanCase = Parameters<ManagedLifecycleState['completeCase']>[0];

export type ManagedResourceLifecycleTiming = ResourceHandleRequest['timing'];
type ResourceVersions = Parameters<ResourceHandleRequest['recordVersions']>[0];

export type ManagedResourceRecord = {
    readonly releaseOwner: () => void;
    readonly checks: ResourceCheckSession | null;
    readonly boundary: LifecycleBoundary;
    readonly dependencyContext: ResourceContext<ResourceMap>;
    readonly descriptor: AnyResourceDefinition;
    readonly external: boolean;
    readonly consumerHandle: unknown;
    readonly ownerHandle: unknown;
    readonly replayScenario: { readonly name: string; readonly value: string; } | null;
};

type ManagedResourceAcquisition = Promise<ManagedResourceRecord>;

export type ManagedLifecycleStores = {
    readonly deleteAcquisition: (boundaryKey: string) => void;
    readonly deleteRecord: (boundaryKey: string) => void;
    readonly existingAcquisition: (boundaryKey: string) => Promise<ManagedResourceRecord> | null;
    readonly existingRecord: (boundaryKey: string) => ManagedResourceRecord | undefined;
    readonly recordCaseError: (testCase: TestPlanCase, message: string, cause: unknown) => void;
    readonly remainingBoundaryUses: (boundaryKey: string) => number;
    readonly rememberAcquisition: (boundaryKey: string, acquisition: ManagedResourceAcquisition) => void;
    readonly rememberRecord: (boundaryKey: string, record: ManagedResourceRecord) => void;
    readonly takeAttemptErrors: (testCase: TestPlanCase, attempt: AttemptId) => readonly ManagedRunnerError[];
    readonly takePendingRunErrors: () => readonly ManagedRunnerError[];
    readonly takeRunErrors: () => readonly ManagedRunnerError[];
    readonly checks: ResourceSessionContract<ResourceContext<ResourceMap>>['resourceChecks'];
    readonly recordVersions: ResourceHandleRequest['recordVersions'];
    readonly resourceVersions: () => readonly ResourceVersions[];
    readonly publishRecord: (record: ManagedResourceRecord) => void;
    readonly readyRecords: () => readonly ManagedResourceRecord[];
    readonly records: () => readonly ManagedResourceRecord[];
};

export type ManagedResourceAcquirer = {
    readonly acquire: (
        resource: AnyResourceDefinition,
        testCase: TestPlanCase,
        signal: AbortSignal
    ) => Promise<ManagedResourceRecord>;
};

export type ResourceLifecycleStoreOptions = {
    readonly testCases: readonly TestPlanCase[];
    readonly boundaryUseCounts: readonly {
        readonly boundaryKey: string;
        readonly count: number;
    }[];
    readonly projectedResources: ResourceProjectionRecords;
    readonly timing: ManagedResourceLifecycleTiming;
};

function caseKey(testCase: TestPlanCase, attempt: AttemptId): string {
    return `${workIdentityKey(testCase.workId)}:${attempt.index}`;
}

function mutableDependencyContext(): Record<string, unknown> {
    return {};
}

export function createManagedStores(options: ResourceLifecycleStoreOptions): ManagedLifecycleStores {
    const acquisitions = new Map<string, ManagedResourceAcquisition>();
    const boundaryUseCounts = new Map(initialBoundaryUseCountsFromRecords(options.boundaryUseCounts));
    const errorsByCase = new Map<string, ManagedRunnerError[]>();
    const observations = new Set<ResourceCheckSession>();
    const records = new Map<string, ManagedResourceRecord>();
    const ready = new Map<string, ManagedResourceRecord>();
    const runErrors: ManagedRunnerError[] = [];
    const versions: ResourceVersions[] = [];

    return {
        deleteAcquisition(boundaryKey) {
            acquisitions.delete(boundaryKey);
        },
        deleteRecord(boundaryKey) {
            records.delete(boundaryKey);
            ready.delete(boundaryKey);
        },
        existingAcquisition(boundaryKey): Promise<ManagedResourceRecord> | null {
            return acquisitions.get(boundaryKey) ?? null;
        },
        existingRecord(boundaryKey) {
            return records.get(boundaryKey);
        },
        recordCaseError(testCase, message, cause) {
            const attempt = currentLifecycleAttempt() ?? { index: 0 };
            const key = caseKey(testCase, attempt);
            const errors = errorsByCase.get(key) ?? [];

            errors.push({
                ...resourceWrapperErrorFromUnknown(message, cause).runnerError(testCase.id, testCase.workId),
                attributedToAttempt: attempt
            });
            errorsByCase.set(key, errors);
        },
        remainingBoundaryUses(boundaryKey) {
            const remaining = (boundaryUseCounts.get(boundaryKey) ?? 0) - 1;

            boundaryUseCounts.set(boundaryKey, remaining);

            return remaining;
        },
        rememberAcquisition(boundaryKey, acquisition) {
            acquisitions.set(boundaryKey, acquisition);
        },
        checks() {
            return Array.from(observations).flatMap(function (observation) {
                return observation.snapshots();
            });
        },
        recordVersions(entry) {
            versions.push(entry);
        },
        resourceVersions() {
            return Array.from(versions);
        },
        rememberRecord(boundaryKey, record) {
            if (record.checks !== null) {
                observations.add(record.checks);
            }
            records.set(boundaryKey, record);
        },
        publishRecord(record) {
            records.set(record.boundary.key, record);
            ready.set(record.boundary.key, record);
        },
        readyRecords() {
            return Array.from(ready.values());
        },
        records() {
            return Array.from(records.values());
        },
        takeAttemptErrors(testCase, attempt) {
            const key = caseKey(testCase, attempt);
            const errors = errorsByCase.get(key) ?? [];

            errorsByCase.delete(key);

            return errors;
        },
        takePendingRunErrors() {
            const errors = Array.from(runErrors);
            runErrors.length = 0;

            return errors;
        },
        takeRunErrors() {
            const errors = Array.from(runErrors);

            runErrors.length = 0;

            return errors;
        }
    };
}

export function resourceProjectionRecordsFromStores(stores: ManagedLifecycleStores): ResourceProjectionRecords {
    return {
        resources: stores.readyRecords().flatMap(function toProjectionRecord(record) {
            if (record.external) {
                return [];
            }
            record.checks?.assertAdmitted();
            const payload = serializeProjectedHandle(record.descriptor, record.ownerHandle, record.dependencyContext);

            return payload === null
                ? []
                : { boundaryKey: record.boundary.key, payload: payload.payload };
        })
    };
}

export function managedResourceHandle(record: ManagedResourceRecord, resource: AnyResourceDefinition): unknown {
    record.checks?.assertAdmitted();
    return exposeResourceHandle(record.replayScenario === null ? resource : record.descriptor, record.consumerHandle);
}

function assertCompatibleResource(
    stores: ManagedLifecycleStores,
    boundary: LifecycleBoundary,
    resource: AnyResourceDefinition
): void {
    const record = stores.existingRecord(boundary.key);

    if (
        record !== undefined &&
        sourceResourceDefinition(record.descriptor) !== sourceResourceDefinition(resource)
    ) {
        throw resourceWrapperLifecycleError(
            `Resource name "${resource.name}" is used by multiple descriptors in one lifecycle boundary.`,
            resource
        );
    }
}

function projectionRecords(records: ResourceProjectionRecords): ReadonlyMap<string, ResourceProjectionPayload> {
    return new Map(records.resources.map(function toEntry(record) {
        return [ record.boundaryKey, record.payload ];
    }));
}

async function installManagedObservation(
    record: ManagedResourceRecord,
    signal: AbortSignal
): Promise<ManagedResourceRecord> {
    const { checks } = record;
    if (checks === null) {
        return record;
    }
    const observation = await acquireOwnedResource(async function installOwnerObservation() {
        await checks.install(signal);
    });
    return {
        ...record,
        releaseOwner() {
            try {
                record.releaseOwner();
            } finally {
                observation.releaseOwner();
            }
        }
    };
}

export async function awaitResourceAcquisitions(acquisitions: readonly Promise<unknown>[]): Promise<void> {
    if (acquisitions.length <= 1) {
        await acquisitions[0];
        return;
    }

    const results = await Promise.allSettled(acquisitions);
    const failure = results.find(function rejected(result) {
        return result.status === 'rejected';
    });
    if (failure !== undefined) {
        throw failure.reason;
    }
}

type ResourceAcquisitionRequest = {
    readonly resource: AnyResourceDefinition;
    readonly boundary: LifecycleBoundary;
    readonly testCase: TestPlanCase;
    readonly signal: AbortSignal;
};

function resourceConsumers(
    testCases: readonly TestPlanCase[],
    request: ResourceAcquisitionRequest
): readonly WorkId[] {
    const { resource, boundary } = request;
    const scopes = new Set([ resource.scope ]);
    return testCases
        .filter(function consumesBoundary(candidate) {
            return caseResourceBoundaryKeys(candidate, scopes).includes(boundary.key);
        })
        .map(function consumerWork(candidate) {
            return candidate.workId;
        });
}

async function recordFailedAcquisition(
    stores: ManagedLifecycleStores,
    boundary: LifecycleBoundary,
    acquisition: Promise<ManagedResourceRecord>
): Promise<ManagedResourceRecord> {
    try {
        return await acquisition;
    } catch (error: unknown) {
        if (stores.existingRecord(boundary.key) === undefined) {
            stores.deleteAcquisition(boundary.key);
        }
        await currentAttachmentExecution()?.markResourceFailure(boundary.key);
        throw error;
    }
}

function replayScenario(
    resource: AnyResourceDefinition,
    testCase: TestPlanCase
): ManagedResourceRecord['replayScenario'] {
    const witness = resourceReplayWitness(resource, testCase);
    return typeof witness?.scenario === 'string'
        ? { name: witness.simulation.name, value: witness.scenario }
        : null;
}

async function acquireBeforeReady(): Promise<never> {
    throw resourceWrapperLifecycleError('Resource lifecycle is not ready.', null);
}

export function createManagedResourceAcquirer(
    stores: ManagedLifecycleStores,
    options: ResourceLifecycleStoreOptions
): ManagedResourceAcquirer {
    const externalProjections = projectionRecords(options.projectedResources);
    let acquireResource: ManagedResourceAcquirer['acquire'] = acquireBeforeReady;

    async function acquireDependencyContext(
        resource: AnyResourceDefinition,
        testCase: TestPlanCase,
        signal: AbortSignal
    ): Promise<ResourceContext<ResourceMap>> {
        const context = mutableDependencyContext();
        const dependencies = Object.entries(resource.dependencies);

        if (dependencies.length > 0) {
            await awaitResourceAcquisitions(dependencies.map(async function acquireDependency([ key, dependency ]) {
                const record = await acquireResource(dependency, testCase, signal);

                context[key] = managedResourceHandle(record, dependency);
            }));
        }

        return Object.freeze(context);
    }

    async function restoreAcquiredResource(
        record: ManagedResourceRecord,
        signal: AbortSignal,
        testCase: TestPlanCase
    ): Promise<ManagedResourceRecord> {
        const witness = resourceReplayWitness(record.descriptor, testCase);
        stores.rememberRecord(record.boundary.key, record);
        try {
            await replayAcquiredResource(record.descriptor, record.ownerHandle, signal, witness);
        } catch (error: unknown) {
            throw resourceReplayError('Simulation witness restore failed', error);
        }
        const exposed = {
            ...record,
            consumerHandle: projectedHandle(record.descriptor, record.ownerHandle, record.dependencyContext)
        };
        stores.publishRecord(exposed);
        return exposed;
    }

    async function startResource(request: ResourceAcquisitionRequest): Promise<ManagedResourceRecord> {
        const { resource, boundary, testCase, signal } = request;
        const dependencyContext = await acquireDependencyContext(resource, testCase, signal);
        const attachments = resource.scope === 'per-case' ? null : currentAttachmentExecution();
        const consumers = attachments === null ? [] : resourceConsumers(options.testCases, request);
        if (attachments !== null) {
            await attachments.registerResourceConsumers(boundary.key, consumers);
        }
        const acquisition = await acquireManagedResourceHandle({
            resource,
            boundary,
            testCase,
            signal,
            dependencies: dependencyContext,
            timing: options.timing,
            recordVersions: stores.recordVersions
        });
        const record = {
            checks: createManagedResourceCheckSession(resource, acquisition.value, function getConsumers() {
                return attachments === null ? resourceConsumers(options.testCases, request) : consumers;
            }),
            releaseOwner: acquisition.releaseOwner,
            boundary,
            dependencyContext,
            descriptor: resource,
            external: false,
            consumerHandle: acquisition.value,
            ownerHandle: acquisition.value,
            replayScenario: replayScenario(resource, testCase)
        };

        stores.rememberRecord(record.boundary.key, record);
        return await restoreAcquiredResource(await installManagedObservation(record, signal), signal, testCase);
    }

    async function startExternalResource(
        resource: AnyResourceDefinition,
        boundary: LifecycleBoundary,
        testCase: TestPlanCase,
        signal: AbortSignal
    ): Promise<ManagedResourceRecord | null> {
        const payload = externalProjections.get(boundary.key);

        if (payload === undefined) {
            return null;
        }

        const dependencyContext = await acquireDependencyContext(resource, testCase, signal);
        const record = {
            boundary,
            dependencyContext,
            descriptor: resource,
            releaseOwner() {
                return undefined;
            },
            external: true,
            consumerHandle: deserializeProjectedHandle(resource, payload, dependencyContext),
            checks: null,
            ownerHandle: null,
            replayScenario: replayScenario(resource, testCase)
        };

        stores.rememberRecord(boundary.key, record);
        stores.publishRecord(record);

        return record;
    }

    async function startAcquisition(request: ResourceAcquisitionRequest): Promise<ManagedResourceRecord> {
        const { resource, boundary, testCase, signal } = request;
        const external = externalProjections.has(boundary.key)
            ? await startExternalResource(resource, boundary, testCase, signal)
            : null;
        return external ?? await startResource(request);
    }

    async function acquire(
        requestedResource: AnyResourceDefinition,
        testCase: TestPlanCase,
        signal: AbortSignal
    ): Promise<ManagedResourceRecord> {
        const resource = replayOwnerDefinition(requestedResource, resourceReplayWitness(requestedResource, testCase));
        const boundary = boundaryFor(requestedResource, testCase);
        const pending = stores.existingAcquisition(boundary.key);
        if (pending !== null) {
            const record = await pending;
            assertCompatibleResource(stores, boundary, resource);
            return record;
        }

        const acquisition = recordFailedAcquisition(
            stores,
            boundary,
            startAcquisition({ resource, boundary, testCase, signal })
        );
        stores.rememberAcquisition(boundary.key, acquisition);
        return await acquisition;
    }

    acquireResource = acquire;

    return { acquire };
}
