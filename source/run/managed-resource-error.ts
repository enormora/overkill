import { currentReplayWitness } from './replay-context.ts';

export function resourceReplayErrorMessage(message: string, cause: unknown): string {
    return `${message}: ${cause instanceof Error ? cause.message : String(cause)}`;
}

export function managedResourceErrorMessage(message: string, cause: unknown): string {
    return currentReplayWitness()?.kind === 'simulation'
        ? resourceReplayErrorMessage(message, cause)
        : `${message}.`;
}

export function resourceOwnerAcquisitionErrorMessage(cause: unknown): string {
    return managedResourceErrorMessage('Resource acquisition failed', cause);
}
