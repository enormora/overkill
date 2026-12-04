import { collectImplementationCatalog } from './run-implementation-catalog.ts';
import { replayExecutionPlan } from './replay-planning.ts';
import type { RunFacts, RunWorkerCountFacts, RunHostProcessFacts } from './run-types.ts';
import { createRunShardHasher, shardCollectedRunPlanCases } from './run-sharding.ts';
import { orderedRunItems } from './run-ordering.ts';
import {
    collectedRunCaseEntriesFromWorkUnits,
    type WorkerPoolPlacementResolution
} from './worker-pool-placement-planning.ts';
import { constrainedScheduling, workResourceConstraints } from './work-unit-resource-constraints.ts';
import { assertCollectedPlanCompatible } from './execution-plan-resolution.ts';
import { resolveRunScheduling } from './run-profile-facts.ts';
import {
    resolveCollectedHost,
    benchmarkPlacementForCases,
    createPlacementResolution,
    type CollectedExecutionPlanInput
} from './collected-placement.ts';

type Scheduling = RunFacts['execution']['scheduling'];

type RecordedPlanningFacts = Pick<
    RunFacts,
    'benchmarkCalibration' | 'benchmarkHost' | 'benchmarkNormalization' | 'reproducibility'
>;
export type CollectedExecutionPlan = {
    readonly recordedFacts: RecordedPlanningFacts | null;
    readonly hostProcess: RunHostProcessFacts | null;
    readonly benchmarkPlacement: RunFacts['benchmarkPlacement'];
    readonly durationHistory: WorkerPoolPlacementResolution['durationHistory'] | null;
    readonly orderedCases: ReturnType<typeof shardCollectedRunPlanCases>;
    readonly placementPlan: WorkerPoolPlacementResolution['placementPlan'] | null;
    readonly scheduling: Scheduling;
    readonly workerCount: RunWorkerCountFacts | null;
};

function orderedCollectedCases(
    input: CollectedExecutionPlanInput,
    placementPlan: WorkerPoolPlacementResolution['placementPlan'] | null,
    shardHasher: Awaited<ReturnType<typeof createRunShardHasher>>
): CollectedExecutionPlan['orderedCases'] {
    if (placementPlan !== null) {
        return collectedRunCaseEntriesFromWorkUnits(input.collectedPlan, placementPlan.units);
    }

    return orderedRunItems(
        shardCollectedRunPlanCases(input.collectedPlan, input.request.shard, shardHasher),
        input.request.order,
        input.request.seed
    );
}

function resolvedScheduling(
    input: CollectedExecutionPlanInput,
    orderedCases: CollectedExecutionPlan['orderedCases']
): Scheduling {
    if (input.planKind === 'worker-pool') {
        return input.profile.execution.scheduling;
    }

    const constraints = workResourceConstraints(
        orderedCases.map(function toWorkId(entry) {
            return entry.workId;
        }),
        input.collectedPlan
    );

    return constrainedScheduling(resolveRunScheduling(input.request, input.profile), constraints);
}

async function createCurrentCollectedExecutionPlan(
    input: CollectedExecutionPlanInput,
    createHasher: typeof createRunShardHasher
): Promise<CollectedExecutionPlan> {
    if (input.planKind === 'supervised') {
        assertCollectedPlanCompatible(input.collectedPlan);
    }

    const shardHasher = await createHasher(input.request.shard);
    const placementResolution = await createPlacementResolution(input, shardHasher);
    const planningFacts = placementResolution ?? {
        durationHistory: null,
        placementPlan: null,
        workerCount: null
    };
    const { placementPlan, workerCount } = planningFacts;
    const orderedCases = orderedCollectedCases(input, placementPlan, shardHasher);

    return {
        recordedFacts: null,
        hostProcess: await resolveCollectedHost(input, orderedCases),
        benchmarkPlacement: placementResolution === null
            ? await benchmarkPlacementForCases(input, orderedCases)
            : placementResolution.benchmarkPlacement,
        durationHistory: planningFacts.durationHistory,
        orderedCases,
        placementPlan,
        scheduling: resolvedScheduling(input, orderedCases),
        workerCount
    };
}

type CollectedImplementationPlan = CollectedExecutionPlan & { readonly implementations: RunFacts['implementations']; };
export async function planCollectedExecution(
    input: CollectedExecutionPlanInput,
    createHasher: typeof createRunShardHasher
): Promise<CollectedImplementationPlan> {
    const plan = replayExecutionPlan(input.collectedPlan) ??
        await createCurrentCollectedExecutionPlan(input, createHasher);
    return { ...plan, implementations: collectImplementationCatalog(plan.orderedCases, input.projectRoot) };
}

export async function createCollectedExecutionPlan(
    input: CollectedExecutionPlanInput
): Promise<CollectedImplementationPlan> {
    return await planCollectedExecution(input, createRunShardHasher);
}
