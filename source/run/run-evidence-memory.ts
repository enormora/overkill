import { AsyncLocalStorage } from 'node:async_hooks';
import type { DiagnosticVolume } from '../engine/diagnostic-volume.ts';

const expandedRunBytes = 268_435_456;
const firstPrintableByte = 0x20;
const quoteByte = 0x22;
const backslashByte = 0x5C;
const controlEscapeBytes = 6;
const shortEscapeBytes = 2;
const plainBytes = 1;

type RetainedEvidence = {
    readonly byteLength: number;
    readonly encodedBytes: number;
};
export type RunEvidenceMemory = {
    readonly retain: (evidence: Uint8Array, envelopeBytes: number) => RetainedEvidence;
    readonly release: (encodedBytes: number) => void;
};

function encodedByteCost(byte: number): number {
    if (byte < firstPrintableByte) {
        return controlEscapeBytes;
    }
    return byte === quoteByte || byte === backslashByte ? shortEscapeBytes : plainBytes;
}

function fittingEvidence(evidence: Uint8Array, availableBytes: number): RetainedEvidence {
    let encodedBytes = 0;
    for (const [ index, byte ] of evidence.entries()) {
        const cost = encodedByteCost(byte);
        if (encodedBytes + cost > availableBytes) {
            return { byteLength: index, encodedBytes };
        }
        encodedBytes += cost;
    }
    return { byteLength: evidence.byteLength, encodedBytes };
}

export function createRunEvidenceMemory(limitBytes: number): RunEvidenceMemory {
    let used = 0;
    return {
        retain(evidence, envelopeBytes) {
            const retained = fittingEvidence(evidence, Math.max(0, limitBytes - used - envelopeBytes));
            const encodedBytes = retained.encodedBytes + envelopeBytes;
            used += encodedBytes;
            return { byteLength: retained.byteLength, encodedBytes };
        },
        release(encodedBytes) {
            used -= encodedBytes;
        }
    };
}

const profileLimitedMemory: RunEvidenceMemory = {
    retain(evidence) {
        return { byteLength: evidence.byteLength, encodedBytes: 0 };
    },
    release() {
        return undefined;
    }
};

const activeMemory = new AsyncLocalStorage<RunEvidenceMemory>();

export function currentRunEvidenceMemory(): RunEvidenceMemory {
    return activeMemory.getStore() ?? profileLimitedMemory;
}

export async function withRunEvidenceMemory<Value>(
    memory: RunEvidenceMemory,
    run: () => Promise<Value>
): Promise<Value> {
    return await activeMemory.run(memory, run);
}

export async function withDiagnosticVolumeMemory<Value>(
    volume: DiagnosticVolume,
    run: () => Promise<Value>
): Promise<Value> {
    return volume === 'unbounded'
        ? await withRunEvidenceMemory(createRunEvidenceMemory(expandedRunBytes), run)
        : await run();
}
