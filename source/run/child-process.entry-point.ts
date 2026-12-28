import { fileURLToPath } from 'node:url';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import {
    childRole,
    benchmarkCalibrationRole,
    supervisedChildRole,
    workerPoolHostRole
} from './child-process-roles.ts';

import {
    analysisProcessGroupArgument,
    startAnalysisOwnerMonitor
} from './supervised-process-group.ts';

installNodePlatform();

async function runSupervisedRole(): Promise<void> {
    if (process.argv.includes(analysisProcessGroupArgument)) {
        await startAnalysisOwnerMonitor();
    }
    const { runNodeSupervisedChild } = await import('./supervised-child/supervised-child.entry-point.ts');
    await runNodeSupervisedChild();
}

const childRoles = new Map<string, () => Promise<void> | void>([
    [ 'corpus-codec', async function runCorpusCodec() {
        await import('./corpus-codec.entry-point.ts');
    } ],
    [ benchmarkCalibrationRole, async function calibrateBenchmark() {
        await import('./benchmark-calibration.entry-point.ts');
    } ],
    [ supervisedChildRole, runSupervisedRole ],
    [ workerPoolHostRole, async function runWorkerPool() {
        const { runWorkerPoolHostRole } = await import('./worker-pool-host-role.ts');
        await runWorkerPoolHostRole();
    } ]
]);

async function runChildProcessRole(role: string | null): Promise<void> {
    if (role !== null) {
        await childRoles.get(role)?.();
    }
}

await runChildProcessRole(
    process.argv[1] === fileURLToPath(import.meta.url) ? childRole(process.argv) : null
);
