import { EventEmitter } from 'node:events';
import type { FreshExecutionRequest, FreshExecutionFactory } from '../run/execution-session-process.ts';
import type { RunExecutionReply } from '../run/execution-session-types.ts';
import { executionSessionRuntime } from './execution-session-runtime.ts';

type HostEvent = readonly [name: 'close' | 'error' | 'exit' | 'message', ...values: readonly unknown[]];
type FreshHostFault =
    'checkpoint' |
    'checkpoint-failure' |
    'error' |
    'exit' |
    'invalid' |
    'late-reply' |
    'none' |
    'send';
type FreshHostFixture = {
    readonly request: FreshExecutionRequest;
    readonly start: FreshExecutionFactory;
    readonly events: readonly string[];
    readonly sent: readonly Readonly<Record<string, unknown>>[];
    readonly failure: Error;
};
function describeHostEvents(
    failure: Error,
    reply: RunExecutionReply
): Readonly<Record<FreshHostFault, readonly HostEvent[]>> {
    const checkpoint: HostEvent = [ 'message', { kind: 'execution-checkpoint', data: { progress: 1 } } ];
    const result: HostEvent = [ 'message', reply ];
    const exit: HostEvent = [ 'exit', 0, null ];
    const close: HostEvent = [ 'close', 0, null ];
    return {
        checkpoint: [ checkpoint, result, exit, close ],
        'checkpoint-failure': [ checkpoint, result, exit, close ],
        error: [ [ 'error', failure ] ],
        exit: [ [ 'exit', 1, null ], [ 'close', 1, null ] ],
        invalid: [ [ 'message', {} ] ],
        'late-reply': [ exit, result, close ],
        none: [ result, exit, close ],
        send: []
    };
}
export async function freshExecutionHost(fault: FreshHostFault): Promise<FreshHostFixture> {
    const fixture = await executionSessionRuntime();
    const { command, lifecycle } = fixture.options;
    const events: string[] = [];
    const sent: Record<string, unknown>[] = [];
    const emitter = new EventEmitter();
    const failure = new Error('fresh host failed');
    const hostEvents = describeHostEvents(failure, fixture.reply)[fault];
    return {
        events,
        sent,
        failure,
        request: {
            command,
            transport: { lifecycle, data: { value: 42 } },
            timeoutMilliseconds: 10,
            observation: {
                signal: AbortSignal.any([]),
                async checkpoint() {
                    events.push('checkpoint');
                    if (fault === 'checkpoint-failure') {
                        throw failure;
                    }
                }
            }
        },
        start() {
            events.push('start');
            const closed = Promise.withResolvers<undefined>();
            return {
                closed: closed.promise,
                pending: new Set(),
                child: {
                    on: emitter.on.bind(emitter),
                    once: emitter.once.bind(emitter),
                    send(message, callback) {
                        events.push('send');
                        sent.push(message);
                        callback(fault === 'send' ? failure : null);
                        for (const [ name, ...values ] of hostEvents) {
                            emitter.emit(name, ...values);
                        }
                        return true;
                    },
                    kill(signal) {
                        events.push(signal);
                        closed.resolve(undefined);
                        return true;
                    }
                }
            };
        }
    };
}
