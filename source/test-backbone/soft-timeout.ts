import { ambientValue } from '../platform/platform.ts';

type ReadRemainingMilliseconds = () => number;

const softTimeoutAbort = Symbol.for('@overkill-dev/engine/SoftTimeoutAbort/v1');
const softDeadline = ambientValue<ReadRemainingMilliseconds>(
    Symbol.for('@overkill-dev/engine/SoftDeadline/v1'),
    'attempt'
);

export function millisecondsUntilSoftTimeout(): number | null {
    return softDeadline.read()?.() ?? null;
}

export async function runWithSoftDeadline<Value>(
    readRemainingMilliseconds: ReadRemainingMilliseconds,
    run: () => Promise<Value>
): Promise<Value> {
    return await softDeadline.runWith(readRemainingMilliseconds, run);
}

export function createSoftTimeoutAbort(): DOMException {
    const reason = new DOMException('This operation was aborted', 'AbortError');
    Object.defineProperty(reason, softTimeoutAbort, { value: true });
    return reason;
}

export function isSoftTimeoutAbort(reason: unknown): boolean {
    return typeof reason === 'object' && reason !== null && Reflect.get(reason, softTimeoutAbort) === true;
}
