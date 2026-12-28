import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import {
    workIdentityKey,
    type WorkId
} from '../test-backbone/identity.ts';
import type { RunOrder, Scheduling, WorkDistribution, WorkGroup, WorkerLifecycle } from '../config/types.ts';
import {
    collectedRunCaseEntries
} from './collected-run-plan.ts';
import { RunExecutionPlanError, type RunExecutionPlanConflict } from './run-errors.ts';
import {
    type RunShardHasher,
    workUnitBelongsToShard
} from './run-sharding.ts';
import { orderedRunItems } from './run-ordering.ts';
import {
    emptyWorkUnitResourceConstraints,
    type CollectedRunFile,
    type CollectedRunPlan,
    type RunSeed,
    type RunShard,
    type WorkUnit,
    type WorkUnitResourceConstraints
} from './run-types.ts';
import {
    constrainedScheduling,
    mergeResourceConstraints,
    workResourceConstraints
} from './work-unit-resource-constraints.ts';
import {
    caseWorkUnitId,
    fileWorkUnitId,
    groupedExecutionBuckets,
    groupWorkUnitId,
    workFromCases
} from './work-unit-identity.ts';

type GroupWorkDistribution = Extract<WorkDistribution, { readonly mode: 'group'; }>;

type WorkUnitShardInput = {
    readonly shard?: RunShard;
    readonly shardHasher?: RunShardHasher | null;
};

type WorkUnitPlanningBaseInput = {
    readonly runConstraints: WorkUnitResourceConstraints;
    readonly fileSetForFile: (file: string) => string | null;
    readonly order: RunOrder;
    readonly seed: RunSeed;
    readonly selectedPlan: CollectedRunPlan;
    readonly scheduling: Scheduling;
    readonly workDistribution: WorkDistribution;
    readonly workerLifecycle: WorkerLifecycle;
};

export type WorkUnitPlanningInput = WorkUnitPlanningBaseInput & WorkUnitShardInput;

type WorkUnitPolicy = {
    readonly order: RunOrder;
    readonly scheduling: Scheduling;
    readonly workerLifecycle: WorkerLifecycle;
};

type PlannedWorkUnit = {
    readonly bucket: string | null;
    readonly order: RunOrder;
    readonly position: number;
    readonly unit: WorkUnit;
};

const defaultRunShard: RunShard = Object.freeze({ index: 1, total: 1 });

function readRunShard(input: WorkUnitPlanningInput): RunShard {
    return input.shard ?? defaultRunShard;
}

function readRunShardHasher(input: WorkUnitPlanningInput): RunShardHasher | null {
    return input.shardHasher ?? null;
}

function profilePolicy(input: WorkUnitPlanningInput): WorkUnitPolicy {
    return {
        order: input.order,
        scheduling: input.scheduling,
        workerLifecycle: input.workerLifecycle
    };
}

function groupOrder(group: WorkGroup, input: WorkUnitPlanningInput): RunOrder {
    if (group.order === 'profile-default') {
        return input.order;
    }

    return group.order;
}

function groupScheduling(group: WorkGroup, input: WorkUnitPlanningInput): Scheduling {
    if (group.scheduling === 'profile-default') {
        return input.scheduling;
    }

    return group.scheduling;
}

function groupWorkerLifecycle(group: WorkGroup, input: WorkUnitPlanningInput): WorkerLifecycle {
    if (group.workerLifecycle === 'profile-default') {
        return input.workerLifecycle;
    }

    return group.workerLifecycle;
}

function groupPolicy(group: WorkGroup, input: WorkUnitPlanningInput): WorkUnitPolicy {
    return {
        order: groupOrder(group, input),
        scheduling: groupScheduling(group, input),
        workerLifecycle: groupWorkerLifecycle(group, input)
    };
}

function orderedNonEmptyWork(
    work: NonEmptyReadonlyArray<WorkId>,
    policy: WorkUnitPolicy,
    seed: RunSeed
): NonEmptyReadonlyArray<WorkId> {
    const orderedWork = orderedRunItems(work, policy.order, seed);
    const firstWork = orderedWork[0];

    if (firstWork === undefined) {
        throw new Error('Ordered execution bucket unexpectedly contained no work.');
    }

    return [ firstWork, ...orderedWork.slice(1) ];
}

type FileWorkUnitInput = {
    readonly file: string;
    readonly group: string | null;
    readonly policy: WorkUnitPolicy;
    readonly seed: RunSeed;
    readonly workItems: NonEmptyReadonlyArray<WorkId>;
};

function fileWorkUnit(input: FileWorkUnitInput): WorkUnit {
    const work = orderedNonEmptyWork(input.workItems, input.policy, input.seed);

    return {
        group: input.group,
        id: fileWorkUnitId(input.file, work[0]),
        order: input.policy.order,
        resourceConstraints: emptyWorkUnitResourceConstraints,
        scheduling: input.policy.scheduling,
        workerLifecycle: input.policy.workerLifecycle,
        work
    };
}

function caseWorkUnit(work: WorkId, policy: WorkUnitPolicy, group: string | null): WorkUnit {
    return {
        group,
        id: caseWorkUnitId(work),
        order: policy.order,
        resourceConstraints: emptyWorkUnitResourceConstraints,
        scheduling: policy.scheduling,
        work: [ work ],
        workerLifecycle: policy.workerLifecycle
    };
}

function workUnitWithResourceConstraints(
    unit: WorkUnit,
    plan: CollectedRunPlan,
    runConstraints: WorkUnitResourceConstraints
): WorkUnit {
    const resourceConstraints = mergeResourceConstraints(runConstraints, workResourceConstraints(unit.work, plan));

    return {
        ...unit,
        resourceConstraints,
        scheduling: constrainedScheduling(unit.scheduling, resourceConstraints)
    };
}

function workUnitsWithResourceConstraints(
    units: readonly WorkUnit[],
    plan: CollectedRunPlan,
    runConstraints: WorkUnitResourceConstraints
): readonly WorkUnit[] {
    return units.map(function withResourceConstraints(unit) {
        return workUnitWithResourceConstraints(unit, plan, runConstraints);
    });
}

function fileWorkUnitsFromCollectedPlan(input: WorkUnitPlanningInput): readonly WorkUnit[] {
    const policy = profilePolicy(input);

    return input.selectedPlan.files.flatMap(function toWorkUnit(file) {
        return groupedExecutionBuckets(workFromCases(file)).map(function toBucketUnit(work) {
            return fileWorkUnit({ file: file.file, group: null, policy, seed: input.seed, workItems: work });
        });
    });
}

function caseWorkUnitsFromCollectedPlan(input: WorkUnitPlanningInput): readonly WorkUnit[] {
    const policy = profilePolicy(input);

    return input.selectedPlan.files.flatMap(function toWorkUnits(file) {
        return workFromCases(file).map(function toCaseWorkUnit(work) {
            return caseWorkUnit(work, policy, null);
        });
    });
}

function filesWithCases(plan: CollectedRunPlan): readonly CollectedRunFile[] {
    return plan.files.filter(function hasCollectedCases(file) {
        return file.cases.length > 0;
    });
}

function rejectWorkDistribution(
    conflict: Extract<RunExecutionPlanConflict, {
        readonly kind: 'work-distribution';
    }>
): never {
    throw new RunExecutionPlanError([ conflict ], undefined);
}

function selectedFileSets(
    plan: CollectedRunPlan,
    fileSetForFile: (file: string) => string | null
): ReadonlyMap<string, string> {
    const fileSets = new Map<string, string>();

    for (const file of filesWithCases(plan)) {
        const fileSet = fileSetForFile(file.file);

        if (fileSet === null) {
            rejectWorkDistribution({
                file: file.file,
                fileSet,
                kind: 'work-distribution',
                reason: 'missing-file-set'
            });
        }

        fileSets.set(file.file, fileSet);
    }

    return fileSets;
}

function assignedGroupFileSets(distribution: GroupWorkDistribution): ReadonlySet<string> {
    return new Set(distribution.groups.flatMap(function toFileSets(group) {
        return group.fileSets;
    }));
}

function assertNoUnmatchedSelectedFileSets(
    plan: CollectedRunPlan,
    distribution: GroupWorkDistribution,
    fileSetForFile: (file: string) => string | null
): ReadonlyMap<string, string> {
    const fileSets = selectedFileSets(plan, fileSetForFile);
    const assignedFileSets = assignedGroupFileSets(distribution);

    for (const [ file, fileSet ] of fileSets) {
        if (!assignedFileSets.has(fileSet)) {
            rejectWorkDistribution({
                file,
                fileSet,
                kind: 'work-distribution',
                reason: 'unmatched-file-set'
            });
        }
    }

    return fileSets;
}

function selectedGroupName(
    distribution: GroupWorkDistribution,
    fileSet: string
): string | null {
    for (const group of distribution.groups) {
        if (group.fileSets.includes(fileSet)) {
            return group.name;
        }
    }

    return null;
}

function groupedFiles(
    plan: CollectedRunPlan,
    group: WorkGroup,
    fileSets: ReadonlyMap<string, string>
): readonly CollectedRunFile[] {
    const groupFileSets = new Set(group.fileSets);

    return plan.files.filter(function fileBelongsToGroup(file) {
        const fileSet = fileSets.get(file.file);

        return fileSet !== undefined && groupFileSets.has(fileSet);
    });
}

function groupWorkUnit(
    group: WorkGroup,
    fileSets: ReadonlyMap<string, string>,
    policy: WorkUnitPolicy,
    input: WorkUnitPlanningInput
): readonly WorkUnit[] {
    const buckets = groupedExecutionBuckets(groupedFiles(input.selectedPlan, group, fileSets).flatMap(workFromCases));

    return buckets.flatMap(function toGroupUnit(bucket) {
        const work = orderedNonEmptyWork(bucket, policy, input.seed);

        return {
            group: group.name,
            id: groupWorkUnitId(group, work[0]),
            order: policy.order,
            resourceConstraints: emptyWorkUnitResourceConstraints,
            scheduling: policy.scheduling,
            work,
            workerLifecycle: policy.workerLifecycle
        };
    });
}

function groupFileWorkUnits(
    group: WorkGroup,
    fileSets: ReadonlyMap<string, string>,
    policy: WorkUnitPolicy,
    input: WorkUnitPlanningInput
): readonly WorkUnit[] {
    return groupedFiles(input.selectedPlan, group, fileSets).flatMap(function toFileWorkUnit(file) {
        return groupedExecutionBuckets(workFromCases(file)).map(function toBucketUnit(work) {
            return fileWorkUnit({
                file: file.file,
                group: group.name,
                policy,
                seed: input.seed,
                workItems: work
            });
        });
    });
}

function groupCaseWorkUnits(
    group: WorkGroup,
    fileSets: ReadonlyMap<string, string>,
    policy: WorkUnitPolicy,
    input: WorkUnitPlanningInput
): readonly WorkUnit[] {
    return groupedFiles(input.selectedPlan, group, fileSets).flatMap(function toCaseUnits(file) {
        return workFromCases(file).map(function toCaseWorkUnit(work) {
            return caseWorkUnit(work, policy, group.name);
        });
    });
}

function groupWorkUnits(
    group: WorkGroup,
    fileSets: ReadonlyMap<string, string>,
    input: WorkUnitPlanningInput
): readonly WorkUnit[] {
    const policy = groupPolicy(group, input);

    if (group.granularity === 'case') {
        return groupCaseWorkUnits(group, fileSets, policy, input);
    }

    if (group.granularity === 'file') {
        return groupFileWorkUnits(group, fileSets, policy, input);
    }

    return groupWorkUnit(group, fileSets, policy, input);
}

function unmatchedFileUnits(
    distribution: GroupWorkDistribution,
    fileSets: ReadonlyMap<string, string>,
    input: WorkUnitPlanningInput
): readonly WorkUnit[] {
    if (distribution.unmatched === 'reject') {
        return [];
    }

    const policy = profilePolicy(input);

    return input.selectedPlan.files.flatMap(function toUnmatchedFileUnit(file) {
        const fileSet = fileSets.get(file.file);

        if (fileSet === undefined || selectedGroupName(distribution, fileSet) !== null) {
            return [];
        }

        return groupedExecutionBuckets(workFromCases(file)).map(function toBucketUnit(work) {
            return fileWorkUnit({ file: file.file, group: null, policy, seed: input.seed, workItems: work });
        });
    });
}

function caseOrder(plan: CollectedRunPlan): ReadonlyMap<string, number> {
    return new Map(
        collectedRunCaseEntries(plan).map(function toEntry(entry, index) {
            return [ workIdentityKey(entry.workId), index ];
        })
    );
}

function unitPosition(
    unit: WorkUnit,
    orderedCases: ReadonlyMap<string, number>
): number {
    return Math.min(
        ...unit.work.map(function toPosition(work) {
            const position = orderedCases.get(workIdentityKey(work));

            if (position === undefined) {
                throw new Error('Planned work unit referenced an unknown collected case.');
            }

            return position;
        })
    );
}

function planWorkUnit(unit: WorkUnit, orderedCases: ReadonlyMap<string, number>): PlannedWorkUnit {
    return {
        bucket: unit.group,
        order: unit.order,
        position: unitPosition(unit, orderedCases),
        unit
    };
}

function bucketKey(unit: PlannedWorkUnit): string {
    return unit.bucket ?? '<unmatched>';
}

function orderedBucketUnits(
    units: readonly PlannedWorkUnit[],
    seed: RunSeed
): readonly PlannedWorkUnit[] {
    const firstUnit = units[0];

    if (firstUnit === undefined) {
        return [];
    }

    return orderedRunItems(units, firstUnit.order, seed);
}

function comparePlannedPosition(left: PlannedWorkUnit, right: PlannedWorkUnit): number {
    return left.position - right.position;
}

function unitsWithLocalOrder(
    units: readonly WorkUnit[],
    plan: CollectedRunPlan,
    globalOrder: RunOrder,
    seed: RunSeed
): readonly WorkUnit[] {
    const orderedCases = caseOrder(plan);
    const profileOrderedUnits = units
        .map(function toPlannedUnit(unit) {
            return planWorkUnit(unit, orderedCases);
        })
        .toSorted(comparePlannedPosition);
    const globallyOrderedUnits = orderedRunItems(profileOrderedUnits, globalOrder, seed);
    const buckets = Map.groupBy(profileOrderedUnits, bucketKey);
    const bucketQueues = new Map(
        Array.from(buckets, function toOrderedBucket([ key, bucket ]) {
            return [ key, Array.from(orderedBucketUnits(bucket, seed)) ];
        })
    );
    const bucketIndexes = new Map<string, number>();

    return globallyOrderedUnits.map(function fillSlot(slot) {
        const key = bucketKey(slot);
        const bucket = bucketQueues.get(key);
        const nextIndex = bucketIndexes.get(key) ?? 0;
        const nextUnit = bucket?.[nextIndex];

        if (nextUnit === undefined) {
            throw new Error('Grouped work distribution lost a planned work unit.');
        }

        bucketIndexes.set(key, nextIndex + 1);

        return nextUnit.unit;
    });
}

function groupWorkUnitsFromCollectedPlan(
    distribution: GroupWorkDistribution,
    input: WorkUnitPlanningInput
): readonly WorkUnit[] {
    const fileSets = distribution.unmatched === 'reject'
        ? assertNoUnmatchedSelectedFileSets(input.selectedPlan, distribution, input.fileSetForFile)
        : selectedFileSets(input.selectedPlan, input.fileSetForFile);
    const units = [
        ...distribution.groups.flatMap(function toGroupUnits(group) {
            return groupWorkUnits(group, fileSets, input);
        }),
        ...unmatchedFileUnits(distribution, fileSets, input)
    ];

    return units;
}

function workUnitsForDistribution(input: WorkUnitPlanningInput): readonly WorkUnit[] {
    if (input.workDistribution.mode === 'case') {
        return caseWorkUnitsFromCollectedPlan(input);
    }

    if (input.workDistribution.mode === 'group') {
        return groupWorkUnitsFromCollectedPlan(input.workDistribution, input);
    }

    return fileWorkUnitsFromCollectedPlan(input);
}

export function workUnitsFromCollectedPlan(
    input: WorkUnitPlanningInput
): readonly WorkUnit[] {
    const units = workUnitsForDistribution(input);
    const shardedUnits = units.filter(function unitBelongsToShard(unit) {
        return workUnitBelongsToShard(unit.id, readRunShard(input), readRunShardHasher(input));
    });

    return workUnitsWithResourceConstraints(
        unitsWithLocalOrder(shardedUnits, input.selectedPlan, input.order, input.seed),
        input.selectedPlan,
        input.runConstraints
    );
}
