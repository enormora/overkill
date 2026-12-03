import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { clearTimeout as clearTimer, setTimeout as scheduleTimer } from 'node:timers';
import { startCpuProfile, startHeapProfile } from 'node:v8';
import { workIdentityKey, type WorkId } from '../engine/identity.ts';
import type {
    BenchmarkProfileKind,
    BenchmarkProfileOutcome,
    BenchmarkProfilePass,
    BenchmarkProfileTarget,
    BenchmarkProfileWindow
} from '../engine/benchmark-profiling.ts';
import { createStoredValue } from '../stored-value.ts';

export const maximumProfileMilliseconds = 1000;
export const maximumProfileInvocations = 32;
export const maximumProfileBytes = 10_485_760;
const maximumReasonLength = 512;
const cpuSamplingIntervalMilliseconds = 1;
const maximumCpuSamples = 2048;
const heapSamplingIntervalBytes = 32_768;
const heapStackDepth = 32;

export function profileExtension(kind: BenchmarkProfileKind): string {
    return kind === 'cpu' ? 'cpuprofile' : 'heapprofile';
}

export function profileWorkKey(work: WorkId): string {
    return createHash('sha256').update(workIdentityKey(work)).digest('hex');
}

export function profileLocation(pass: BenchmarkProfilePass, work: WorkId): string {
    return join(pass.directory, profileWorkKey(work));
}

export function describeProfileFailure(error: unknown): string {
    return error instanceof Error ? error.message.slice(0, maximumReasonLength) : 'Benchmark profiling failed.';
}

type Profiler = { readonly stop: () => string; };

function startProfiler(kind: BenchmarkProfileKind): Profiler {
    return kind === 'cpu'
        ? startCpuProfile({ sampleInterval: cpuSamplingIntervalMilliseconds, maxBufferSize: maximumCpuSamples })
        : startHeapProfile({
            sampleInterval: heapSamplingIntervalBytes,
            stackDepth: heapStackDepth,
            includeObjectsCollectedByMajorGC: true,
            includeObjectsCollectedByMinorGC: true
        });
}

type WindowEnd = { readonly window: BenchmarkProfileWindow; readonly profile: string; } | {
    readonly window: BenchmarkProfileWindow;
    readonly reason: string;
};
type ProfileSession = {
    readonly isOpen: () => boolean;
    readonly stop: () => WindowEnd;
};

function stopProfiler(profiler: Profiler, started: number): WindowEnd {
    const window = {
        elapsedMilliseconds: performance.now() - started,
        limitMilliseconds: maximumProfileMilliseconds
    };
    try {
        return { window, profile: profiler.stop() };
    } catch (error: unknown) {
        return { window, reason: describeProfileFailure(error) };
    }
}

export function openProfileSession(kind: BenchmarkProfileKind): ProfileSession {
    const profiler = startProfiler(kind);
    const started = performance.now();
    const captured = createStoredValue<WindowEnd | null>(null);
    const timeout = scheduleTimer(function endWindow() {
        captured.write(stopProfiler(profiler, started));
    }, maximumProfileMilliseconds);
    timeout.unref();
    return {
        isOpen() {
            return captured.read() === null && performance.now() - started < maximumProfileMilliseconds;
        },
        stop() {
            clearTimer(timeout);
            const end = captured.read() ?? stopProfiler(profiler, started);
            captured.write(end);
            return end;
        }
    };
}

function isFailedCapture(end: WindowEnd): end is Extract<WindowEnd, { readonly reason: string; }> {
    return Object.hasOwn(end, 'reason');
}

type CaptureOutput = {
    readonly outcome: BenchmarkProfileOutcome;
    readonly profile: string | null;
};

export function describeCapture(
    end: WindowEnd,
    target: BenchmarkProfileTarget,
    path: string,
    failure: string | null
): CaptureOutput {
    const { window } = end;
    if (isFailedCapture(end)) {
        return { outcome: { status: 'incomplete', target, window, path: null, reason: end.reason }, profile: null };
    }
    const { profile } = end;
    if (Buffer.byteLength(profile) > maximumProfileBytes) {
        const reason = 'Profile exceeded the file size limit.';
        return { outcome: { status: 'incomplete', target, window, reason, path: null }, profile: null };
    }
    const outcome: BenchmarkProfileOutcome = failure === null
        ? { status: 'captured', target, window, path }
        : { status: 'incomplete', target, window, path, reason: failure };
    return { outcome, profile };
}
