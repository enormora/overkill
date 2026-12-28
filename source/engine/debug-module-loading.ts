import { withModuleLoadingScope } from '../module-loading-scope.ts';
import { currentDebugAttempt, type DebugAttempt, withDebugRecording } from '../test-backbone/debug-attempt.ts';

const nanosecondsPerMicrosecond = 1000;

type DebugModuleOperation = {
    readonly phase: 'load' | 'resolve';
    readonly specifier: string;
    readonly resolvedUrl: string;
    readonly start: bigint;
};
export function captureDebugModule(
    attempt: DebugAttempt,
    operation: DebugModuleOperation,
    nowNanoseconds: () => bigint
): void {
    if (currentDebugAttempt() !== attempt || !attempt.isOpen()) {
        return;
    }
    const origin = attempt.bodyOrigin();
    if (origin === null) {
        return;
    }
    attempt.module({
        phase: operation.phase,
        specifier: operation.specifier,
        resolvedUrl: operation.resolvedUrl,
        atNanoseconds: (operation.start - origin).toString(),
        durationMicroseconds: Number(nowNanoseconds() - operation.start) / nanosecondsPerMicrosecond
    });
}

export async function withDebugModuleRecording<Value>(
    attempt: DebugAttempt,
    operation: () => Promise<Value>
): Promise<Value> {
    return await withModuleLoadingScope({
        resolve(specifier, _parentURL, nextResolve) {
            const start = process.hrtime.bigint();
            const resolved = nextResolve();
            captureDebugModule(
                attempt,
                { phase: 'resolve', specifier, resolvedUrl: resolved.url, start },
                process.hrtime.bigint
            );
            return resolved;
        },
        load(url, nextLoad) {
            const start = process.hrtime.bigint();
            const loaded = nextLoad();
            captureDebugModule(
                attempt,
                { phase: 'load', specifier: url, resolvedUrl: url, start },
                process.hrtime.bigint
            );
            return loaded;
        }
    }, async function recordAttempt() {
        return await withDebugRecording(attempt, operation);
    });
}
