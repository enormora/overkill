import type { StoredRunValue } from './supervised-run-state.ts';
import type { WorkUnit } from './run-types.ts';
import type { QueuedWorkUnit } from './worker-pool-pending-splitting.ts';
import type {
    LeaseReservation,
    WorkUnitQueue
} from './worker-pool-dispatch-state.ts';

export type CompatibleBatchingState = {
    readonly batchId: StoredRunValue<number>;
    readonly pendingUnits: WorkUnitQueue<QueuedWorkUnit>;
};

export type CompatibleBatchingDependencies = {
    readonly comparePriority: (left: QueuedWorkUnit, right: QueuedWorkUnit) => number;
    readonly compatibleLaneCount: (item: QueuedWorkUnit) => number;
    readonly laneCanLease: (item: QueuedWorkUnit) => boolean;
    readonly reserve: (member: QueuedWorkUnit) => LeaseReservation;
};

export type CompatibleBatchLeaseParts = {
    readonly envelopeId: string | null;
    readonly members: readonly [QueuedWorkUnit, ...readonly QueuedWorkUnit[]];
    readonly reservation: LeaseReservation;
};

function uniqueText(values: readonly string[]): readonly string[] {
    return Array.from(new Set(values));
}

function stableText(values: readonly string[]): readonly string[] {
    return uniqueText(values).toSorted(function compareText(left, right) {
        return left.localeCompare(right);
    });
}

function workFile(work: WorkUnit['work'][number]): string | null {
    return work.case.file;
}

function unitPathEnvelope(unit: WorkUnit): readonly (string | null)[] {
    return Array.from(new Set(unit.work.map(workFile))).toSorted(function compareFile(left, right) {
        return String(left).localeCompare(String(right));
    });
}

function resourceConstraintEnvelope(unit: WorkUnit): unknown {
    return {
        affinityKeys: stableText(unit.resourceConstraints.affinityKeys),
        capacityWeight: unit.resourceConstraints.capacityWeight,
        duplicateExecution: stableText(unit.resourceConstraints.duplicateExecution),
        faultDomains: stableText(unit.resourceConstraints.faultDomains),
        serialKeys: stableText(unit.resourceConstraints.serialKeys),
        singleWorkerKeys: stableText(unit.resourceConstraints.singleWorkerKeys)
    };
}

const executionEnvelopeKeys = new WeakMap<WorkUnit, string>();

function executionEnvelopeKey(unit: WorkUnit): string {
    const cached = executionEnvelopeKeys.get(unit);
    if (cached !== undefined) {
        return cached;
    }

    const key = JSON.stringify({
        familyVariant: unit.id.familyVariant,
        paths: unitPathEnvelope(unit),
        resourceConstraints: resourceConstraintEnvelope(unit),
        runtimes: unit.id.runtimes,
        scheduling: unit.scheduling,
        workerLifecycle: unit.workerLifecycle,
        workload: unit.id.workload
    });
    executionEnvelopeKeys.set(unit, key);
    return key;
}

function batchableItem(item: QueuedWorkUnit): boolean {
    return item.unit.workerLifecycle === 'reuse';
}

function batchCompatibleCandidates(
    state: CompatibleBatchingState,
    item: QueuedWorkUnit,
    dependencies: CompatibleBatchingDependencies
): readonly QueuedWorkUnit[] {
    const envelope = executionEnvelopeKey(item.unit);
    return state.pendingUnits.all().filter(function hasCompatibleEnvelope(candidate) {
        return batchableItem(candidate) &&
            executionEnvelopeKey(candidate.unit) === envelope &&
            dependencies.laneCanLease(candidate);
    });
}

function batchMembers(
    state: CompatibleBatchingState,
    item: QueuedWorkUnit,
    dependencies: CompatibleBatchingDependencies
): readonly [QueuedWorkUnit, ...QueuedWorkUnit[]] {
    if (!batchableItem(item)) {
        return [ item ];
    }

    const compatibleLanes = dependencies.compatibleLaneCount(item);
    const compatible = batchCompatibleCandidates(state, item, dependencies);
    const additionalLimit = compatibleLanes <= 1
        ? compatible.length
        : Math.max(0, Math.ceil(compatible.length / compatibleLanes) - 1);
    if (additionalLimit === 0) {
        return [ item ];
    }

    const candidates = compatible
        .filter(function isAdditional(candidate) {
            return candidate !== item;
        })
        .toSorted(dependencies.comparePriority)
        .slice(0, additionalLimit);

    return [ item, ...candidates ];
}

function nextBatchEnvelopeId(
    state: CompatibleBatchingState,
    members: readonly QueuedWorkUnit[]
): string | null {
    if (members.length === 1) {
        return null;
    }

    const id = state.batchId.read() + 1;

    state.batchId.write(id);

    return `batch-${id}`;
}

function reserveBatch(
    members: readonly [QueuedWorkUnit, ...QueuedWorkUnit[]],
    dependencies: CompatibleBatchingDependencies
): LeaseReservation {
    const reservations = members.map(dependencies.reserve);

    return {
        faultDomains: reservations.flatMap(function toFaultDomains(reservation) {
            return reservation.faultDomains;
        }),
        hardKeys: reservations.flatMap(function toHardKeys(reservation) {
            return reservation.hardKeys;
        })
    };
}

export function compatibleBatchLeaseParts(
    state: CompatibleBatchingState,
    item: QueuedWorkUnit,
    dependencies: CompatibleBatchingDependencies
): CompatibleBatchLeaseParts {
    const members = batchMembers(state, item, dependencies);

    return {
        envelopeId: nextBatchEnvelopeId(state, members),
        members,
        reservation: reserveBatch(members, dependencies)
    };
}
