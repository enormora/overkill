import { workUnitIdentityKey } from './work-unit-identity.ts';
import type { PlacementPlan, RunExecutionFacts, ResolvedRun, WorkUnit } from './run-types.ts';
import type {
    CreatedWorkerPool,
    RunOrchestratorDependencies,
    WorkerPoolCreationOptions
} from './run-orchestrator-dependencies.ts';
import { createRoutedPool, type WorkerPoolRoute } from './worker-pool-routing.ts';
import { emptyTimingSpanMetadata, type RunTimingMeasurement } from './run-timing-collection.ts';
import { workerPoolRunResourceOwnerLane } from './worker-pool-protocol.ts';

export type WorkerPoolExecutionFacts = Extract<RunExecutionFacts, { readonly processModel: 'worker-pool'; }>;

type WorkerPoolConstruction = {
    readonly createdPool: CreatedWorkerPool | null;
    readonly dependencies: Pick<RunOrchestratorDependencies, 'createWorkerPool'>;
    readonly resolvedRun: ResolvedRun;
    readonly timing?: RunTimingMeasurement | null;
};

type WorkerPoolExecutionPool = {
    readonly destroyPool: boolean;
    readonly pool: CreatedWorkerPool;
};

function copiedHostProcess(execution: WorkerPoolExecutionFacts): WorkerPoolCreationOptions['hostProcess'] {
    return execution.hostProcess.kind === 'direct'
        ? { kind: 'direct' }
        : {
            kind: 'child',
            nodeArguments: Array.from(execution.hostProcess.nodeArguments)
        };
}

function unitsByKey(units: readonly WorkUnit[]): ReadonlyMap<string, WorkUnit> {
    return new Map(units.map(function toEntry(unit) {
        return [ workUnitIdentityKey(unit.id), unit ];
    }));
}

function assignedUnits(plan: PlacementPlan): readonly WorkUnit[] {
    const units = unitsByKey(plan.units);

    return plan.assignments.map(function toUnit(assignment) {
        const unit = units.get(workUnitIdentityKey(assignment.unit));

        if (unit === undefined) {
            throw new Error('Placement assignment referenced an unknown work unit.');
        }

        return unit;
    });
}

function laneLifecycle(
    laneLifecycles: ReadonlyMap<string, WorkerPoolCreationOptions['workerLifecycle']>,
    lane: string,
    workerLifecycle: WorkerPoolCreationOptions['workerLifecycle']
): WorkerPoolCreationOptions['workerLifecycle'] {
    const existingLifecycle = laneLifecycles.get(lane);

    if (existingLifecycle !== undefined && existingLifecycle !== workerLifecycle) {
        throw new Error('Placement lane cannot mix worker lifecycle policies.');
    }

    return workerLifecycle;
}

export function placementLaneLifecycles(
    plan: PlacementPlan
): ReadonlyMap<string, WorkerPoolCreationOptions['workerLifecycle']> {
    const laneLifecycles = new Map<string, WorkerPoolCreationOptions['workerLifecycle']>();
    const units = assignedUnits(plan);

    plan.assignments.forEach(function recordLaneLifecycle(assignment, index) {
        const unit = units[index];

        if (unit === undefined) {
            throw new Error('Placement assignment referenced an unknown work unit.');
        }

        laneLifecycles.set(assignment.lane, laneLifecycle(laneLifecycles, assignment.lane, unit.workerLifecycle));
    });

    return laneLifecycles;
}

type WorkerPoolOptionsInput = {
    readonly execution: WorkerPoolExecutionFacts;
    readonly resolvedRun: ResolvedRun;
    readonly timing: RunTimingMeasurement | null;
    readonly workerCount: number;
    readonly workerLifecycle: WorkerPoolCreationOptions['workerLifecycle'];
};

function workerPoolOptions(input: WorkerPoolOptionsInput): WorkerPoolCreationOptions {
    const timingOption = input.timing === null ? {} : { timing: input.timing };

    return {
        cwd: input.resolvedRun.cwd,
        hostProcess: copiedHostProcess(input.execution),
        testFamily: input.execution.testFamily,
        ...timingOption,
        workerCount: input.workerCount,
        workerLifecycle: input.workerLifecycle
    };
}

function createEmptyExecutionPool(
    input: WorkerPoolConstruction,
    execution: WorkerPoolExecutionFacts
): WorkerPoolExecutionPool {
    return {
        destroyPool: input.createdPool === null,
        pool: input.createdPool ?? input.timing?.measure(
            'worker-pool.start',
            emptyTimingSpanMetadata(),
            function createTimedEmptyWorkerPool() {
                return input.dependencies.createWorkerPool(
                    workerPoolOptions({
                        execution,
                        resolvedRun: input.resolvedRun,
                        timing: input.timing ?? null,
                        workerCount: 0,
                        workerLifecycle: execution.workerLifecycle
                    })
                );
            }
        ) ?? input.dependencies.createWorkerPool(
            workerPoolOptions({
                execution,
                resolvedRun: input.resolvedRun,
                timing: input.timing ?? null,
                workerCount: 0,
                workerLifecycle: execution.workerLifecycle
            })
        )
    };
}

function createExecutionWorkerPool(
    input: WorkerPoolConstruction,
    execution: WorkerPoolExecutionFacts,
    workerLifecycle: WorkerPoolCreationOptions['workerLifecycle']
): CreatedWorkerPool {
    const options = workerPoolOptions({
        execution,
        resolvedRun: input.resolvedRun,
        timing: input.timing ?? null,
        workerCount: 1,
        workerLifecycle
    });

    return input.timing?.measure(
        'worker-pool.start',
        emptyTimingSpanMetadata(),
        function createTimedWorkerPool() {
            return input.dependencies.createWorkerPool(options);
        }
    ) ?? input.dependencies.createWorkerPool(options);
}

function runResourceOwnerRoutes(
    input: WorkerPoolConstruction,
    execution: WorkerPoolExecutionFacts,
    needsInfrastructureOwner: boolean
): readonly WorkerPoolRoute[] {
    if (!needsInfrastructureOwner) {
        return [];
    }

    return [
        {
            lane: workerPoolRunResourceOwnerLane,
            pool: createExecutionWorkerPool(input, execution, 'reuse'),
            workerLifecycle: 'reuse'
        }
    ];
}

function shareableSingleLaneLifecycle(
    placementPlan: PlacementPlan,
    laneLifecycles: ReadonlyMap<string, WorkerPoolCreationOptions['workerLifecycle']>,
    needsInfrastructureOwner: boolean
): WorkerPoolCreationOptions['workerLifecycle'] | null {
    const [ lane ] = placementPlan.lanes;

    if (lane === undefined || placementPlan.lanes.length !== 1) {
        return null;
    }

    const workerLifecycle = laneLifecycles.get(lane.id);

    return workerLifecycle === undefined || needsInfrastructureOwner
        ? null
        : workerLifecycle;
}

function placementNeedsInfrastructureOwner(placementPlan: PlacementPlan): boolean {
    return placementPlan.resourceOwnership.owners.some(function usesInfrastructureWorker(owner) {
        return owner.placement.kind === 'infrastructure-worker';
    });
}

function reusableCollectionPool(
    pool: CreatedWorkerPool | null,
    lifecycle: WorkerPoolCreationOptions['workerLifecycle']
): CreatedWorkerPool | null {
    const requiresFreshWorker = lifecycle === 'fresh-worker-per-unit';
    return pool?.options.isolateWorkers === requiresFreshWorker ? pool : null;
}

function executionRoutes(
    input: WorkerPoolConstruction,
    execution: WorkerPoolExecutionFacts,
    placementPlan: PlacementPlan,
    laneLifecycles: ReadonlyMap<string, WorkerPoolCreationOptions['workerLifecycle']>
): readonly WorkerPoolRoute[] {
    let collectionPool = input.createdPool;
    return placementPlan.lanes.map(function toRoute(lane) {
        const workerLifecycle = laneLifecycles.get(lane.id);

        if (workerLifecycle === undefined) {
            throw new Error('Placement lane has no assigned worker lifecycle.');
        }

        const shared = reusableCollectionPool(collectionPool, workerLifecycle);
        if (shared !== null) {
            collectionPool = null;
        }
        return {
            lane: lane.id,
            pool: shared ?? createExecutionWorkerPool(input, execution, workerLifecycle),
            workerLifecycle
        };
    });
}

function createLaneExecutionPool(
    input: WorkerPoolConstruction,
    execution: WorkerPoolExecutionFacts,
    placementPlan: PlacementPlan
): WorkerPoolExecutionPool {
    const laneLifecycles = placementLaneLifecycles(placementPlan);
    const needsInfrastructureOwner = placementNeedsInfrastructureOwner(placementPlan);
    const singleLaneLifecycle = shareableSingleLaneLifecycle(
        placementPlan,
        laneLifecycles,
        needsInfrastructureOwner
    );

    if (singleLaneLifecycle !== null) {
        const shared = reusableCollectionPool(input.createdPool, singleLaneLifecycle);
        return {
            destroyPool: shared === null,
            pool: shared ?? createExecutionWorkerPool(input, execution, singleLaneLifecycle)
        };
    }

    const routes = executionRoutes(input, execution, placementPlan, laneLifecycles);
    const ownerRoutes = runResourceOwnerRoutes(input, execution, needsInfrastructureOwner);

    return {
        destroyPool: true,
        pool: createRoutedPool([ ...routes, ...ownerRoutes ], input.createdPool)
    };
}

export function createWorkerExecutionPool(
    input: WorkerPoolConstruction,
    placementPlan: PlacementPlan,
    execution: WorkerPoolExecutionFacts
): WorkerPoolExecutionPool {
    if (placementPlan.lanes.length === 0) {
        return createEmptyExecutionPool(input, execution);
    }

    return createLaneExecutionPool(input, execution, placementPlan);
}
