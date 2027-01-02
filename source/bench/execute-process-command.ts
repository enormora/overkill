import { disposeProcessChild } from './process-child.ts';
import { measureProcessCommand, type ProcessExecutionInput } from './process-execution.ts';
import { prepareProcessLauncher } from './process-launcher.ts';
import type { ProcessProbe } from './process-probe-session.ts';
import type { ProcessExecution } from './process-protocol.ts';

async function connectProcessProbe(): Promise<ProcessProbe> {
    const { createProcessProbe } = await import('./process-probe-session.ts');
    return await createProcessProbe();
}

export async function executeProcessCommand(input: ProcessExecutionInput): Promise<ProcessExecution> {
    return await measureProcessCommand(input, {
        prepare: prepareProcessLauncher,
        probe: connectProcessProbe,
        dispose: disposeProcessChild,
        now: process.hrtime.bigint
    });
}
