import { describeProfileFailure, profileExtension } from '../run/benchmark-profile-evidence.ts';
import type { BenchmarkProfileOutcome } from '../engine/benchmark-profiling.ts';
import type { ChildProfileRequest } from './process-protocol.ts';
import {
    describeCapture,
    openProfileSession,
    scheduleProfileStop,
    type ProfileScheduler
} from './benchmark-profile-capture.ts';

type WriteProfile = (path: string, value: string) => void;

function writeChildOutcome(write: WriteProfile, location: string, outcome: BenchmarkProfileOutcome): void {
    write(`${location}.json`, JSON.stringify(outcome));
}

function captureNodeChild(request: ChildProfileRequest, write: WriteProfile, schedule: ProfileScheduler): () => void {
    const { kind, location } = request;
    const session = openProfileSession(kind, schedule);
    const target = { kind: 'node-child' as const, pid: process.pid, threadId: 0, nodeVersion: process.versions.node };
    const path = `${location}.${profileExtension(kind)}`;
    let saved = false;
    return function stop() {
        if (saved) {
            return;
        }
        saved = true;
        const { outcome, profile } = describeCapture(session.stop(), target, path, null);
        if (profile !== null) {
            write(path, profile);
        }
        writeChildOutcome(write, location, outcome);
    };
}

export function startRequestedChildProfile(
    request: ChildProfileRequest,
    write: WriteProfile,
    schedule: ProfileScheduler
): () => void {
    try {
        return captureNodeChild(request, write, schedule);
    } catch (error: unknown) {
        writeChildOutcome(write, request.location, { status: 'unavailable', reason: describeProfileFailure(error) });
        return function () {
            return undefined;
        };
    }
}

export function startNodeChildProfile(request: ChildProfileRequest, write: WriteProfile): () => void {
    return startRequestedChildProfile(request, write, scheduleProfileStop);
}
