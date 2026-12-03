import { readFile } from 'node:fs/promises';
import { benchmarkProfileOutcomeSchema } from '../engine/benchmark-profile-schema.ts';
import type { BenchmarkProfilePass, BenchmarkProfileOutcome } from '../engine/benchmark-profiling.ts';
import { childProfileContext } from './process-protocol.ts';
import { createProcessSamplingSession } from './process-sampling.ts';
import { describeProfileFailure, profileLocation } from './benchmark-profile-capture.ts';
import { createProfileInvocations } from './benchmark-profile-invocation.ts';
import type { SamplingSessionInput } from './benchmark-sampling-types.ts';

type ChildMeasurement = Extract<SamplingSessionInput['measurement'], { readonly mode: 'module' | 'process'; }>;

async function readChildProfile(location: string, reason: string | null): Promise<BenchmarkProfileOutcome> {
    try {
        return benchmarkProfileOutcomeSchema.parse(JSON.parse(await readFile(`${location}.json`, 'utf8')));
    } catch {
        return { status: 'unavailable', reason: reason ?? 'The Node child did not return profiling evidence.' };
    }
}

async function invokeProfiledChild(
    input: SamplingSessionInput,
    pass: BenchmarkProfilePass,
    measurement: ChildMeasurement,
    location: string
): Promise<string | null> {
    const processes = createProcessSamplingSession(
        measurement.mode === 'module' ? { mode: 'process', instrumentation: 'off' } : measurement,
        input.scope.signal
    );
    try {
        const samples = createProfileInvocations(input, processes);
        await samples.warmup();
        await childProfileContext.run({ kind: pass.kind, location }, samples.measure);
        await samples.settle();
        return null;
    } catch (error: unknown) {
        return describeProfileFailure(error);
    } finally {
        await processes.dispose();
    }
}

export async function profileChildWorkload(
    input: SamplingSessionInput,
    pass: BenchmarkProfilePass,
    measurement: ChildMeasurement
): Promise<BenchmarkProfileOutcome> {
    if (measurement.mode === 'process' && measurement.instrumentation !== 'node') {
        return { status: 'unavailable', reason: 'External command profiling requires Node process instrumentation.' };
    }
    const location = profileLocation(pass, input.scope.workId);
    const reason = await invokeProfiledChild(input, pass, measurement, location);
    const outcome = await readChildProfile(location, reason);
    return reason === null || outcome.status === 'unavailable' ? outcome : {
        ...outcome,
        status: 'incomplete',
        reason
    };
}
