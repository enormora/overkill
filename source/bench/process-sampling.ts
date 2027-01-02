import { createStoredValue, type StoredValue } from '../stored-value.ts';
import {
    currentAttachmentLimits,
    defaultAttachmentLimits
} from '../packages/resources/attachment-context.entry-point.ts';
import { createProcessHelper, type ProcessHelper } from './process-helper.ts';
import type { ProcessMeasurementStrategy } from './process-measurement.ts';
import { createProcessEvidence, type ProcessEvidence, type ProcessPhase } from './process-evidence.ts';
import { MeasurementContractError } from './measurement-contract-error.ts';
import { createProcessInvocation, type ProcessSampleLifetime } from './process-invocation.ts';
import type { ModuleImportObservation } from './module-measurement.ts';

export type ProcessSamplingSession = {
    readonly sample: (phase: ProcessPhase) => ProcessSampleLifetime;
    readonly moduleImport: (observation: ModuleImportObservation) => void;
    readonly dispose: () => Promise<void>;
};
export type ProcessSamplingRuntime = { readonly platform: string; readonly helper: typeof createProcessHelper; };
type ProcessBenchmarkSession = {
    readonly strategy: ProcessMeasurementStrategy;
    readonly runtime: ProcessSamplingRuntime;
    readonly signal: AbortSignal;
    readonly evidence: ProcessEvidence;
    readonly disposed: StoredValue<boolean>;
};

function createSampleHelper(session: ProcessBenchmarkSession): ProcessHelper {
    if (session.disposed.read()) {
        throw new MeasurementContractError('Process sampling session is closed.', {});
    }
    const maximum = defaultAttachmentLimits.maxInlineBytes;
    const maximumBytes = Math.min(currentAttachmentLimits()?.maxInlineBytes ?? maximum, maximum);
    return session.runtime.helper(session.strategy.instrumentation, maximumBytes);
}

async function closeSampleHelper(helper: StoredValue<ProcessHelper | null>): Promise<void> {
    const owned = helper.read();
    helper.write(null);
    await owned?.close();
}

function createSessionSample(session: ProcessBenchmarkSession, phase: ProcessPhase): ProcessSampleLifetime {
    const helper = createStoredValue<ProcessHelper | null>(null);
    const invocation = createProcessInvocation({
        helper() {
            const created = createSampleHelper(session);
            helper.write(created);
            return created;
        },
        signal: session.signal,
        observe(execution) {
            session.evidence.append(phase, execution);
        }
    });
    return {
        ...invocation,
        async dispose() {
            try {
                await invocation.dispose();
            } finally {
                await closeSampleHelper(helper);
            }
        }
    };
}

export function openProcessSamplingSession(
    strategy: ProcessMeasurementStrategy,
    signal: AbortSignal,
    runtime: ProcessSamplingRuntime
): ProcessSamplingSession {
    if (runtime.platform !== 'linux' && runtime.platform !== 'darwin') {
        throw new MeasurementContractError('Process benchmarks support Linux and macOS.', {});
    }
    const session: ProcessBenchmarkSession = {
        strategy,
        runtime,
        signal,
        evidence: createProcessEvidence(),
        disposed: createStoredValue(false)
    };
    return {
        moduleImport: session.evidence.moduleImport,
        sample(phase) {
            return createSessionSample(session, phase);
        },
        async dispose() {
            session.disposed.write(true);
            await session.evidence.retain();
        }
    };
}

export function createProcessSamplingSession(
    strategy: ProcessMeasurementStrategy,
    signal: AbortSignal
): ProcessSamplingSession {
    return openProcessSamplingSession(strategy, signal, { platform: process.platform, helper: createProcessHelper });
}
