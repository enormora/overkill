import { BroadcastChannel as NodeBroadcastChannel, receiveMessageOnPort } from 'node:worker_threads';
import { withRunnerInfrastructure } from '../execution-ownership.ts';

export function openWorkerBroadcast(name: string): NodeBroadcastChannel {
    return withRunnerInfrastructure(function createBroadcast() {
        return new NodeBroadcastChannel(name);
    });
}

export function drainWorkerBroadcast(channel: NodeBroadcastChannel, receive: (message: unknown) => void): void {
    for (;;) {
        const received: unknown = Reflect.apply(receiveMessageOnPort, undefined, [ channel ]);
        if (typeof received !== 'object' || received === null) {
            return;
        }
        receive(Reflect.get(received, 'message'));
    }
}
