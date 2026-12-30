import { createStoredValue } from '../stored-value.ts';
import { debugBodyStarted, debugBodyCompleted } from './debug-attempt.ts';
import type { AssertionRecorder } from './assertion-recorder.ts';
import type { ExecutedCase } from './test-result.ts';

export type CaseBodyCompletion<Value> = {
    readonly kind: 'interrupted';
    readonly result: ExecutedCase;
} | {
    readonly kind: 'returned';
    readonly value: Value;
} | {
    readonly kind: 'threw';
    readonly error: unknown;
};

export type CaseInterruption = {
    readonly result: () => ExecutedCase | null;
    readonly run: <Value>(operation: () => Promise<Value>) => Promise<CaseBodyCompletion<Value>>;
};

async function completeBody<Value>(operation: () => Promise<Value>): Promise<CaseBodyCompletion<Value>> {
    try {
        return { kind: 'returned', value: await operation() };
    } catch (error: unknown) {
        return { kind: 'threw', error };
    }
}

export function createCaseInterruption(
    completion: Promise<ExecutedCase> | null,
    recorder: AssertionRecorder
): CaseInterruption {
    const terminal = createStoredValue<ExecutedCase | null>(null);
    async function retainInterruption(pending: Promise<ExecutedCase>): Promise<CaseBodyCompletion<never>> {
        const result = await pending;
        recorder.close('interrupted');
        terminal.write(result);
        return { kind: 'interrupted', result };
    }
    const interrupted = completion === null ? null : retainInterruption(completion);
    return {
        result: terminal.read,
        async run(operation) {
            const completed = terminal.read();
            if (completed !== null) {
                return { kind: 'interrupted', result: completed };
            }
            debugBodyStarted();
            const body = completeBody(operation);
            const result = interrupted === null ? await body : await Promise.race([ body, interrupted ]);
            debugBodyCompleted(result);
            return result;
        }
    };
}
