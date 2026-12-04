import { fileURLToPath } from 'node:url';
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

export const childProcessEntryPointUrl = import.meta.url;

async function runSupervisedRole(): Promise<void> {
    if (process.argv.includes(analysisProcessGroupArgument)) {
        await startAnalysisOwnerMonitor();
    }
    if (import.meta.url.endsWith('.js')) {
        const { packagedSupervisorRuntime } = await import('./packaged-supervisor-runtime.ts');
        if (await packagedSupervisorRuntime.runPackagedSupervisor(process.cwd())) {
            return;
        }
    }
    const { runNodeSupervisedChild } = await import('./supervised-child.entry-point.ts');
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

runChildProcessRole(
    process.argv[1] === fileURLToPath(childProcessEntryPointUrl) ? childRole(process.argv) : null
)
    .catch(function throwChildProcessRoleError(error: unknown) {
        throw error;
    });
