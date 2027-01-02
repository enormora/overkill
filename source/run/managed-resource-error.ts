import { messageWithReasons } from '../compare/failure-reasons.ts';

export function resourceReplayErrorMessage(message: string, cause: unknown): string {
    return `${message}: ${cause instanceof Error ? cause.message : String(cause)}`;
}

export function managedResourceErrorMessage(message: string, cause: unknown): string {
    return messageWithReasons(`${message}.`, cause);
}

export function resourceOwnerAcquisitionErrorMessage(cause: unknown): string {
    return managedResourceErrorMessage('Resource acquisition failed', cause);
}
