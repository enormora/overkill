import { EventEmitter } from 'node:events';
import type { StartedChildProcess } from '../engine/child-process-ownership.ts';

type KillResponse = 'exits' | 'fails' | 'ignores';
export type SimulatedChildProcesses = {
    readonly readActiveResourceTypes: () => readonly string[];
    readonly start: (command: string, response: KillResponse) => StartedChildProcess;
};

export function simulateChildProcesses(): SimulatedChildProcesses {
    const referenced = new Set<symbol>();
    let nextPid = 100;
    return {
        readActiveResourceTypes() {
            return [
                'TCPSocketWrap',
                ...Array.from(referenced, function toResourceType() {
                    return 'ProcessWrap';
                })
            ];
        },
        start(command, response) {
            const events = new EventEmitter();
            const identity = Symbol(command);
            let signalCode: string | null = null;
            const pid = nextPid;
            nextPid += 1;
            referenced.add(identity);
            return {
                exitCode: null,
                pid,
                spawnargs: command.split(' '),
                get signalCode() {
                    return signalCode;
                },
                kill(signal) {
                    if (response === 'exits') {
                        signalCode = signal;
                        referenced.delete(identity);
                        events.emit('exit');
                    } else if (response === 'fails') {
                        events.emit('error');
                    }
                },
                off(event, listener) {
                    events.off(event, listener);
                },
                once(event, listener) {
                    events.once(event, listener);
                },
                ref() {
                    referenced.add(identity);
                },
                unref() {
                    referenced.delete(identity);
                }
            };
        }
    };
}
