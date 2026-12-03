import { clearTimeout as clearTimer, setTimeout as scheduleTimer } from 'node:timers';
import { startCpuProfile, startHeapProfile } from 'node:v8';
import { describeProfileFailure } from '../run/benchmark-profile-evidence.ts';
import type {
    BenchmarkProfileKind,
    BenchmarkProfileOutcome,
    BenchmarkProfileTarget,
    BenchmarkProfileWindow
} from '../engine/benchmark-profiling.ts';
import { createStoredValue } from '../stored-value.ts';

const maximumProfileMilliseconds = 1000;
export const maximumProfileInvocations = 32;
const maximumProfileBytes = 10_485_760;
const cpuSamplingIntervalMilliseconds = 1;
const maximumCpuSamples = 2048;
const heapSamplingIntervalBytes = 32_768;
const heapStackDepth = 32;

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

export type WindowEnd = { readonly window: BenchmarkProfileWindow; readonly profile: string; } | {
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

export type ProfileScheduler = (expire: () => void, milliseconds: number) => () => void;

export const scheduleProfileStop: ProfileScheduler = function scheduleProfileStop(expire, milliseconds) {
    const timeout = scheduleTimer(expire, milliseconds);
    timeout.unref();
    return function cancelDeadline() {
        clearTimer(timeout);
    };
};

export function openProfileSession(kind: BenchmarkProfileKind, schedule: ProfileScheduler): ProfileSession {
    const profiler = startProfiler(kind);
    const started = performance.now();
    const captured = createStoredValue<WindowEnd | null>(null);
    const cancel = schedule(function endWindow() {
        captured.write(stopProfiler(profiler, started));
    }, maximumProfileMilliseconds);
    return {
        isOpen() {
            return captured.read() === null && performance.now() - started < maximumProfileMilliseconds;
        },
        stop() {
            cancel();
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
