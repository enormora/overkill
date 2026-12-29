import { workIdentityKey } from '../test-backbone/identity.ts';
import type { WitnessFile } from '../test-backbone/witness-file.ts';
import { RunCollectionError } from './run-errors.ts';
import { simulationWitnessOwners, type ResourceBoundaryCase } from './resource-lifecycle-boundaries.ts';
import { availableReplayResourceOwners } from './replay-resource-owners.ts';
import { collectedRunCaseEntries } from './collected-run-plan.ts';
import type {
    ResolvedRun,
    PlacementPlan,
    CollectedRunPlan,
    RunFacts,
    RunWorkerCountFacts,
    RunHostProcessFacts
} from './run-types.ts';
import type { ReplayPlanningFacts } from './replay-record-types.ts';
import { currentReplay, currentReplayWitness } from './replay-context.ts';

type ReplayExecutionPlan = {
    readonly recordedFacts: ReplayPlanningFacts;
    readonly hostProcess: RunHostProcessFacts | null;
    readonly benchmarkPlacement: RunFacts['benchmarkPlacement'];
    readonly durationHistory: RunFacts['durationHistory'];
    readonly orderedCases: ReturnType<typeof collectedRunCaseEntries>;
    readonly placementPlan: PlacementPlan | null;
    readonly scheduling: RunFacts['execution']['scheduling'];
    readonly workerCount: RunWorkerCountFacts | null;
};

function assertPropertyTarget(
    target: CollectedRunPlan['files'][number]['cases'][number],
    witness: Extract<WitnessFile, { readonly kind: 'property'; }>
): void {
    const expected = witness.target.kind === 'property-value' ? 'property' : 'nested';
    if (target.property?.definition.kind !== expected) {
        throw new RunCollectionError(
            'Witness property target no longer matches its declaration.',
            { cause: null },
            'loader'
        );
    }
}
function assertSimulationTarget(
    target: ResourceBoundaryCase,
    witness: Extract<WitnessFile, { readonly kind: 'simulation'; }>
): void {
    if (simulationWitnessOwners(target, witness).length !== 1) {
        throw new RunCollectionError('Simulation witness resource is missing or ambiguous.', { cause: null }, 'loader');
    }
}
export function assertWitnessSelection(collection: CollectedRunPlan, witness: WitnessFile): void {
    const selected = collectedRunCaseEntries(collection);
    const [ target ] = selected;
    if (target === undefined || selected.length !== 1) {
        throw new RunCollectionError('Witness replay target is missing or ambiguous.', { cause: null }, 'loader');
    }
    if (witness.kind === 'property') {
        assertPropertyTarget(target.testCase, witness);
    } else {
        assertSimulationTarget({ ...target.testCase, id: target.id, workId: target.workId }, witness);
    }
}
export function replayExecutionPlan(collection: CollectedRunPlan): ReplayExecutionPlan | null {
    const replay = currentReplay();
    const witness = currentReplayWitness();
    if (witness !== null) {
        assertWitnessSelection(collection, witness);
    }
    if (replay?.kind !== 'record') {
        return null;
    }
    const saved = replay.record.facts;
    const byIdentity = new Map(
        collectedRunCaseEntries(collection).map(function keyed(entry) {
            return [ workIdentityKey(entry.workId), entry ];
        })
    );
    const orderedCases = saved.cases.map(function restoreOrder(entry) {
        const selected = byIdentity.get(workIdentityKey(entry.workId));
        if (selected === undefined) {
            throw new TypeError('Recorded work is missing its case metadata.');
        }
        return selected;
    });
    return {
        recordedFacts: saved,
        hostProcess: saved.execution.hostProcess,
        benchmarkPlacement: saved.benchmarkPlacement,
        durationHistory: saved.durationHistory,
        orderedCases,
        placementPlan: saved.execution.placementPlan,
        scheduling: saved.execution.scheduling,
        workerCount: saved.execution.workerCount
    };
}

export function replayPlacementPlan(run: ResolvedRun, plan: PlacementPlan): PlacementPlan {
    if (currentReplay()?.kind !== 'record' || run.plan.kind === 'local') {
        return plan;
    }
    return availableReplayResourceOwners(plan, run.plan.collectedPlan);
}
