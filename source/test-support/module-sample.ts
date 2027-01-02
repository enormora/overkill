import type { TestScope } from '@overkill-dev/test';
import { createModuleSample, type ModuleSampleLifetime } from '../bench/module-sampling.ts';
import { processMeasurement } from '../bench/process-measurement.ts';
import { createProcessSamplingSession } from '../bench/process-sampling.ts';

export async function acquireModuleSample(
    cleanup: TestScope['cleanup'],
    signal: AbortSignal
): Promise<ModuleSampleLifetime> {
    const session = createProcessSamplingSession(processMeasurement({ instrumentation: 'off' }), signal);
    cleanup(session.dispose);
    const sample = createModuleSample(session, 'measured');
    cleanup(sample.dispose);
    return sample;
}
