import {
    MessageChannel as NodeMessageChannel,
    type MessagePort as NodeMessagePort
} from 'node:worker_threads';
import { messageWithReasons } from '../compare/failure-reasons.ts';
import type { RunnerError } from '../engine/run-result.ts';
import type { AttemptId, WorkId } from '../test-backbone/identity.ts';
import type { WorkerPoolTask } from './worker-pool-protocol.ts';
import type { WorkerPoolRunRuntime } from './worker-pool-runtime.ts';

type WorkerPoolResourceTask = Exclude<WorkerPoolTask, { readonly kind: 'collect' | 'run'; }>;

export type WorkerPoolTaskChannel = {
    readonly close: () => void;
    readonly port: NodeMessagePort;
};

export function resourceTaskChannel(): WorkerPoolTaskChannel {
    const { port1, port2 } = new NodeMessageChannel();

    return {
        close() {
            port2.close();
        },
        port: port1
    };
}

function portTransferList(port: NodeMessagePort): readonly NodeMessagePort[] {
    return [ port ];
}

export async function runResourceTask(
    runtime: WorkerPoolRunRuntime,
    task: WorkerPoolResourceTask,
    limitMilliseconds: number
): Promise<unknown> {
    const { wallClock } = runtime.dependencies;
    const controller = new AbortController();
    const timeout = wallClock.setTimeout(function abortTimedOutResourceTask() {
        controller.abort(new Error(`Worker-pool task "${task.kind}" exceeded ${limitMilliseconds} ms.`));
    }, limitMilliseconds);

    try {
        return await runtime.pool.run(task, {
            name: 'runTask',
            signal: controller.signal,
            transferList: portTransferList(task.port)
        });
    } catch (error: unknown) {
        controller.signal.throwIfAborted();
        throw error;
    } finally {
        wallClock.clearTimeout(timeout);
    }
}

export function resourceLifecycleError(message: string, cause: unknown): RunnerError {
    return {
        attributedToAttempt: null,
        attributedTo: null,
        attributedToWork: null,
        cause,
        diagnostics: [],
        message: messageWithReasons(message, cause),
        subtype: 'runtime-policy'
    };
}

type ResourcePreparation = { readonly attempt: AttemptId; readonly work: WorkId; };

export function resourcePreparationFailure(preparation: ResourcePreparation, cause: unknown): RunnerError {
    const { attempt, work } = preparation;

    return {
        attributedTo: work.case,
        attributedToWork: work,
        attributedToAttempt: attempt,
        cause,
        diagnostics: [],
        message: messageWithReasons('Resource owner preparation failed.', cause),
        subtype: 'artifact'
    };
}
