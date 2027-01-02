const softTimeoutAbort = Symbol.for('@overkill-dev/engine/SoftTimeoutAbort/v1');

export function createSoftTimeoutAbort(): DOMException {
    const reason = new DOMException('This operation was aborted', 'AbortError');
    Object.defineProperty(reason, softTimeoutAbort, { value: true });
    return reason;
}

export function isSoftTimeoutAbort(reason: unknown): boolean {
    return typeof reason === 'object' && reason !== null && Reflect.get(reason, softTimeoutAbort) === true;
}
