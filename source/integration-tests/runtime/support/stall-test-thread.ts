export function stallTestThread(timeoutMilliseconds: number | null): string {
    const argumentsText = timeoutMilliseconds === null ? '' : `,${timeoutMilliseconds}`;
    return `Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)),0,0${argumentsText});`;
}
