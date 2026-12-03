import { writeFile } from 'node:fs/promises';
import { isMainThread, threadId } from 'node:worker_threads';
import { describeProfileFailure, profileExtension } from '../run/benchmark-profile-evidence.ts';
import type { BenchmarkProfilePass, BenchmarkProfileOutcome } from '../engine/benchmark-profiling.ts';
import {
    describeCapture,
    openProfileSession,
    scheduleProfileStop
} from './benchmark-profile-capture.ts';

async function runProfileInvocations(
    run: (isOpen: () => boolean) => Promise<void>,
    isOpen: () => boolean
): Promise<string | null> {
    try {
        await run(isOpen);
        return null;
    } catch (error: unknown) {
        return describeProfileFailure(error);
    }
}

export async function captureExecutionProfile(
    pass: BenchmarkProfilePass,
    location: string,
    run: (isOpen: () => boolean) => Promise<void>
): Promise<BenchmarkProfileOutcome> {
    const target = {
        kind: isMainThread ? 'supervised-process' as const : 'worker' as const,
        nodeVersion: process.versions.node,
        pid: process.pid,
        threadId
    };
    const session = openProfileSession(pass.kind, scheduleProfileStop);
    const failure = await runProfileInvocations(run, session.isOpen);
    const path = `${location}.${profileExtension(pass.kind)}`;
    const { outcome, profile } = describeCapture(session.stop(), target, path, failure);
    if (profile !== null) {
        await writeFile(path, profile, { mode: 0o600 });
    }
    return outcome;
}
