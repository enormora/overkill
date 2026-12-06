import { writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { isMainThread } from 'node:worker_threads';
import { observeNodeChild, type NodeChildObservation } from '../../bench/process-node-observation.ts';

export const processNodeProbeEntryPointUrl = new URL(import.meta.url);
const maximumRequestBytes = 32;

function observeSnapshotRequests(socket: Socket, observation: NodeChildObservation, stopProfile: () => void): void {
    let request = '';
    socket.on('data', function snapshotRequested(chunk: Buffer) {
        request += chunk.toString();
        if (request === 'snapshot\n') {
            stopProfile();
            socket.write(`${JSON.stringify(observation.snapshot())}\n`);
            request = '';
        } else if (request.length > maximumRequestBytes) {
            socket.destroy();
        }
    });
}

function retainChildEvidence(path: string, value: string): void {
    // eslint-disable-next-line node/no-sync -- Exit listeners cannot await the final telemetry write.
    writeFileSync(path, value, { mode: 0o600 });
}

function childRuntimeProbe(port: number, token: string, reportPath: string, stopProfile: () => void): void {
    const observation = observeNodeChild();
    const socket = connect({ host: '127.0.0.1', port });
    socket.unref();
    socket.on('error', function disconnectedObserver() {
        socket.destroy();
    });
    socket.on('connect', function identifyProbe() {
        socket.write(`${JSON.stringify({ token, pid: process.pid })}\n`);
    });
    observeSnapshotRequests(socket, observation, stopProfile);
    process.once('exit', function retainFinalSnapshot() {
        stopProfile();
        retainChildEvidence(reportPath, JSON.stringify(observation.snapshot()));
        observation.dispose();
    });
}

async function startChildProfiling(kind: 'cpu' | 'heap', location: string): Promise<() => void> {
    const { startNodeChildProfile } = await import('../../bench/child-profile-capture.ts');
    return startNodeChildProfile({ kind, location }, retainChildEvidence);
}

const endpoint = process.env.OVERKILL_BENCH_PROBE_PORT;
const token = process.env.OVERKILL_BENCH_PROBE_TOKEN;
const reportPath = process.env.OVERKILL_BENCH_PROBE_REPORT;
if (isMainThread && endpoint !== undefined && token !== undefined && reportPath !== undefined) {
    delete process.env.OVERKILL_BENCH_PROBE_PORT;
    delete process.env.OVERKILL_BENCH_PROBE_TOKEN;
    delete process.env.OVERKILL_BENCH_PROBE_REPORT;
    const kind = process.env.OVERKILL_BENCH_PROFILE_KIND;
    const location = process.env.OVERKILL_BENCH_PROFILE_LOCATION;
    const isCpuKindOrIsHeapKind = kind === 'cpu' || kind === 'heap';
    const stopProfile = isCpuKindOrIsHeapKind && location !== undefined
        ? await startChildProfiling(kind, location)
        : function () {
            return undefined;
        };
    delete process.env.OVERKILL_BENCH_PROFILE_KIND;
    delete process.env.OVERKILL_BENCH_PROFILE_LOCATION;
    childRuntimeProbe(Number(endpoint), token, reportPath, stopProfile);
}
