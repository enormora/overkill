import { writeFile } from 'node:fs/promises';
import type { AssertionResult } from '../assertion-protocol/assertion-node.ts';
import type { BenchmarkProfilePass, BenchmarkProfileOutcome } from '../engine/benchmark-profiling.ts';
import { describeProfileFailure, profileLocation } from '../run/benchmark-profile-evidence.ts';
import { profileChildWorkload } from './benchmark-child-profiling.ts';
import { createProfileInvocations } from './benchmark-profile-invocation.ts';
import { maximumProfileInvocations } from './benchmark-profile-capture.ts';
import { captureExecutionProfile } from './execution-profile-capture.ts';
import { readMeasurementTarget } from './measurement-target.ts';
import type { SamplingSessionInput } from './benchmark-sampling-types.ts';

async function profileWorkload(
    input: SamplingSessionInput,
    pass: BenchmarkProfilePass
): Promise<BenchmarkProfileOutcome> {
    if (input.measurement.mode === 'module' || input.measurement.mode === 'process') {
        return await profileChildWorkload(input, pass, input.measurement);
    }
    const target = readMeasurementTarget(input.measurement);
    if (target !== null && target.identity.scope !== 'executing-runtime') {
        return {
            status: 'unavailable',
            reason: 'The workload uses a measurement target outside the executing Node runtime.'
        };
    }
    const samples = createProfileInvocations(input, null);
    await samples.warmup();
    return await captureExecutionProfile(
        pass,
        profileLocation(pass, input.scope.workId),
        async function capture(isOpen) {
            for (let invocation = 0; invocation < maximumProfileInvocations && isOpen(); invocation += 1) {
                await samples.measure();
                await samples.settle();
            }
        }
    );
}

async function attemptProfile(
    input: SamplingSessionInput,
    pass: BenchmarkProfilePass
): Promise<BenchmarkProfileOutcome> {
    try {
        return await profileWorkload(input, pass);
    } catch (error: unknown) {
        return { status: 'unavailable', reason: describeProfileFailure(error) };
    }
}

export async function profileBenchmark(
    input: SamplingSessionInput,
    pass: BenchmarkProfilePass
): Promise<AssertionResult> {
    const outcome = await attemptProfile(input, pass);
    const location = profileLocation(pass, input.scope.workId);
    await writeFile(`${location}.json`, JSON.stringify(outcome), { mode: 0o600 });
    return {
        actual: true,
        check: 'true',
        sourceLocations: input.locations,
        source: 'assert',
        message: 'Benchmark diagnostic pass finished.'
    };
}
