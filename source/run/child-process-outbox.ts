import { withRunnerInfrastructure } from '../execution-ownership.ts';
import { childProcessEnvelope, type ChildProcessEnvelope } from './child-process-protocol.ts';

export type ChildProcessOutbox = {
    readonly send: (message: unknown) => void;
    readonly disconnect: () => Promise<void>;
    readonly flush: () => Promise<void>;
};

export type SendChildProcessMessage = (
    message: ChildProcessEnvelope<unknown>,
    complete: (error: Error | null) => void
) => boolean;
type ChildProcessIpc = {
    readonly send: SendChildProcessMessage | null;
    readonly disconnect: (() => void) | null;
};

export function createChildProcessOutbox(correlationId: string, ipc: ChildProcessIpc): ChildProcessOutbox {
    let pending = 0;
    let drain: PromiseWithResolvers<null> | null = null;
    let failure: Error | null = null;

    async function waitForDrain(): Promise<null> {
        drain = drain ?? withRunnerInfrastructure(function observePendingDeliveries() {
            return Promise.withResolvers<null>();
        });
        return await drain.promise;
    }

    function finishDelivery(): void {
        pending -= 1;
        if (pending === 0) {
            drain?.resolve(null);
            drain = null;
        }
    }

    async function flush(): Promise<void> {
        for (let remaining = pending; remaining > 0; remaining = pending) {
            await waitForDrain();
        }
        if (failure !== null) {
            throw failure;
        }
    }

    return {
        send(message) {
            withRunnerInfrastructure(function sendInfrastructureMessage() {
                pending += 1;
                let delivered = false;
                function complete(error: Error | null): void {
                    failure = failure ?? error;
                    if (!delivered) {
                        delivered = true;
                        finishDelivery();
                    }
                }
                if (ipc.send === null) {
                    complete(null);
                    return;
                }
                try {
                    ipc.send(childProcessEnvelope(correlationId, message), complete);
                } catch (error: unknown) {
                    complete(error instanceof Error ? error : new Error('Child IPC send failed.', { cause: error }));
                }
            });
        },
        flush,
        async disconnect() {
            try {
                await flush();
            } finally {
                ipc.disconnect?.();
            }
        }
    };
}
