import type { CaseRunnerError } from '../test-backbone/runner-error.ts';
import type { SimulationWitnessFile } from '../test-backbone/witness-file.ts';
import type { AnyResourceDefinition } from '../resources/resources.ts';
import { bindResourceScenarios, resolvedResourceScenarioBindings } from '../resources/resource-scenario-binding.ts';
import { assertWitnessReplaySupported, restoreResourceWitness } from '../resources/witness-replay.ts';
import { resourceWrapperLifecycleError } from '../resources/resource-wrapper-error.ts';
import { simulationWitnessOwners, type ResourceBoundaryCase } from './resource-lifecycle-boundaries.ts';
import { resourceReplayErrorMessage } from './managed-resource-error.ts';
import { currentReplayWitness } from './replay-context.ts';

export function resourceReplayError(message: string, cause: unknown): CaseRunnerError {
    return resourceWrapperLifecycleError(resourceReplayErrorMessage(message, cause), cause);
}

function selectedSimulationWitness(): SimulationWitnessFile | null {
    const witness = currentReplayWitness();
    return witness?.kind === 'simulation' ? witness : null;
}

export function resourceReplayWitness(
    resource: AnyResourceDefinition,
    testCase: ResourceBoundaryCase
): SimulationWitnessFile | null {
    const witness = selectedSimulationWitness();
    if (witness === null) {
        return null;
    }
    const [ owner ] = simulationWitnessOwners(testCase, witness);
    return owner?.ownerName === resource.name ? witness : null;
}
export function replayResourceDefinition(
    resource: AnyResourceDefinition,
    witness: SimulationWitnessFile | null
): AnyResourceDefinition {
    const isMissingScenario = witness?.scenario === null;
    if (isMissingScenario || witness === null) {
        return resource;
    }
    const slot = resource.scenarios[witness.simulation.name];
    if (slot?.values.includes(witness.scenario) !== true) {
        throw new TypeError(`Simulation witness scenario is unavailable: ${witness.scenario}`);
    }
    return bindResourceScenarios(resource, {
        ...resolvedResourceScenarioBindings(resource),
        [witness.simulation.name]: witness.scenario
    });
}
export function replayOwnerDefinition(
    resource: AnyResourceDefinition,
    witness: SimulationWitnessFile | null
): AnyResourceDefinition {
    if (witness === null) {
        return resource;
    }
    try {
        assertWitnessReplaySupported(resource);
        return replayResourceDefinition(resource, witness);
    } catch (error: unknown) {
        throw resourceReplayError('Incompatible simulation witness', error);
    }
}

export async function replayAcquiredResource(
    resource: AnyResourceDefinition,
    handle: unknown,
    signal: AbortSignal,
    witness: SimulationWitnessFile | null
): Promise<void> {
    if (witness !== null) {
        signal.throwIfAborted();
        await restoreResourceWitness(resource, {
            handle,
            witness,
            signal,
            seed: witness.seed === null ? null : BigInt(witness.seed)
        });
        signal.throwIfAborted();
    }
}
