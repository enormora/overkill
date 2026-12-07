import { calibrationMachineClass, readCalibrationHostMetadata } from './calibration-machine.ts';
import { expectedReferenceChecksum, referenceChecksum } from './cpu-reference-workload.ts';
import type { BenchmarkCalibrationResult } from './host-calibration-result.ts';

export const hostReferenceCalibration = {
    iterations: 2_000_000,
    sampleCount: 7,
    workload: 'integer-mix-v1'
} as const;

const nanosecondsPerMicrosecond = 1000;
const medianDivisor = 2;

type ReferenceCalibration = {
    readonly checksum: number;
    readonly iterations: typeof hostReferenceCalibration.iterations;
    readonly medianMicroseconds: number;
    readonly samplesMicroseconds: readonly number[];
    readonly workload: typeof hostReferenceCalibration.workload;
};

function calibrationSamples(): readonly number[] | null {
    const samples: number[] = [];
    for (let index = 0; index < hostReferenceCalibration.sampleCount; index += 1) {
        const startedAt = process.hrtime.bigint();
        const checksum = referenceChecksum();
        const elapsedMicroseconds = Number(process.hrtime.bigint() - startedAt) / nanosecondsPerMicrosecond;
        if (
            checksum !== expectedReferenceChecksum || !Number.isFinite(elapsedMicroseconds) || elapsedMicroseconds <= 0
        ) {
            return null;
        }
        samples.push(elapsedMicroseconds);
    }
    return samples;
}

function referenceCalibration(): ReferenceCalibration | null {
    if (referenceChecksum() !== expectedReferenceChecksum) {
        return null;
    }

    const samples = calibrationSamples();
    if (samples === null) {
        return null;
    }
    const sorted = samples.toSorted(function byDuration(left, right) {
        return left - right;
    });
    const medianMicroseconds = sorted[Math.floor(hostReferenceCalibration.sampleCount / medianDivisor)];
    return medianMicroseconds === undefined ? null : {
        checksum: expectedReferenceChecksum,
        iterations: hostReferenceCalibration.iterations,
        medianMicroseconds,
        samplesMicroseconds: samples,
        workload: hostReferenceCalibration.workload
    };
}

export function calibrateBenchmarkHost(): BenchmarkCalibrationResult {
    const metadata = readCalibrationHostMetadata(Array.from(process.execArgv));
    if (metadata.cpuModels.length === 0) {
        return {
            kind: 'non-comparable',
            metadata,
            reason: 'CPU metadata is unavailable for machine-class attribution.'
        };
    }
    const context = referenceCalibration();
    return context === null
        ? { kind: 'non-comparable', metadata, reason: 'CPU reference calibration did not produce valid samples.' }
        : { context, kind: 'comparable', machineClass: calibrationMachineClass(metadata), metadata };
}
