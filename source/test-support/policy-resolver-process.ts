import { EventEmitter } from 'node:events';
import type { PolicyResolverFactory } from '../packages/stryker-runner/mutation-policy-process.ts';

type PolicyResolverEvent =
    { readonly name: 'close' | 'exit'; readonly code: number; } |
    { readonly name: 'message'; readonly message: unknown; };

export function policyResolverProcess(eventsAfterRequest: readonly PolicyResolverEvent[]): PolicyResolverFactory {
    return function startResolver() {
        const emitter = new EventEmitter();
        return {
            once: emitter.once.bind(emitter),
            send(_message, callback) {
                callback(null);
                for (const event of eventsAfterRequest) {
                    if (event.name === 'message') {
                        emitter.emit('message', event.message);
                    } else {
                        emitter.emit(event.name, event.code, null);
                    }
                }
                return true;
            },
            kill() {
                return false;
            }
        };
    };
}
