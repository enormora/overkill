import { AssertionError } from 'node:assert';

type AssertionFailure = {
    readonly summary: string | undefined;
    readonly actual: unknown;
    readonly expected: unknown;
};

export function captureThrownError(operation: () => unknown): Error | undefined {
    try {
        operation();
        return undefined;
    } catch (error: unknown) {
        return error instanceof Error ? error : undefined;
    }
}

export async function captureRejectedError(operation: () => PromiseLike<unknown>): Promise<Error | undefined> {
    try {
        await operation();
        return undefined;
    } catch (error: unknown) {
        return error instanceof Error ? error : undefined;
    }
}

export function errorSummary(error: Error | undefined): string | undefined {
    return error?.message.split('\n', 1)[0];
}

export function captureAssertionFailure(operation: () => unknown): AssertionFailure {
    const error = captureThrownError(operation);
    if (!(error instanceof AssertionError)) {
        throw new Error('Expected the operation to throw an assertion error.', { cause: error });
    }
    return { summary: errorSummary(error), actual: error.actual, expected: error.expected };
}
