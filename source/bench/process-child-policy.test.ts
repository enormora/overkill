import { table, suite, test, testDouble } from '@overkill-dev/test';

import { fixtureUsage, recordUsage } from '../test-support/command-usage.ts';
import { pipeProcess, terminalProcess, processLaunch, stoppedProcess } from '../test-support/process-child-runtime.ts';
import { launchPipeProcess, launchTerminalProcess, sendProcessGroupSignal, stopProcessChild } from './process-child.ts';
import { ProcessDeadlineError } from './process-deadline.ts';

export const testNode = suite('process transport ownership', [
    test('captures separate pipe streams and waits for output closure', async function (scope) {
        const fixture = pipeProcess(null, 42);
        fixture.receive('output', 'warning');
        await fixture.child.write('input');
        fixture.child.closeInput();
        fixture.finish(0, null);
        const [ exit ] = await Promise.all([ fixture.child.exit, fixture.child.closed ]);
        scope.assert.deepEqual(exit, { code: 0, signal: null, time: 1234n, usage: fixtureUsage });
        scope.assert.deepEqual(
            { pid: fixture.child.pid, input: fixture.input, ended: fixture.stdin.writableEnded },
            { pid: 42, input: [ 'input' ], ended: true }
        );
        scope.assert.partialDeepEqual(fixture.output.snapshot(), {
            stdout: { text: 'output' },
            stderr: { text: 'warning' }
        });
        return scope.assert.collect();
    }),
    test('observes usage from the launch of a pipe process to its exit', function (scope) {
        const fixture = pipeProcess(null, 42);
        scope.assert.deepEqual(fixture.usage, [ 'launched' ]);
        fixture.finish(0, null);
        scope.assert.deepEqual(fixture.usage, [ 'launched', { exited: 42 } ]);
        return scope.assert.collect();
    }),
    test('observes usage from the launch of a terminal process to its exit', function (scope) {
        const fixture = terminalProcess();
        scope.assert.deepEqual(fixture.usage, [ 'launched' ]);
        fixture.exit(0, undefined);
        scope.assert.deepEqual(fixture.usage, [ 'launched', { exited: 42 } ]);
        return scope.assert.collect();
    }),
    test('rejects resizing a pipe process', function (scope) {
        const fixture = pipeProcess(null, 42);
        fixture.finish(0, null);
        scope.assert.throws(function () {
            fixture.child.resize(1, 1);
        }, { message: 'Pipe commands cannot resize a terminal.' });
        return scope.assert.collect();
    }),
    test('retains missing process ids and signal termination', async function (scope) {
        const fixture = pipeProcess(null, undefined);
        fixture.events.emit('exit', null, 'SIGTERM');
        fixture.events.emit('close');
        scope.assert.equal(fixture.child.pid, null);
        scope.assert.deepEqual(await fixture.child.exit, {
            code: null,
            signal: 'SIGTERM',
            time: 1234n,
            usage: fixtureUsage
        });
        await fixture.child.closed;
        return scope.assert.collect();
    }),
    table({
        title: 'propagates child-process failures',
        cases: [ 'child', 'input' ] as const,
        caseTitle(failure) {
            return failure;
        },
        async test(scope) {
            const error = new Error(scope.parameters);
            const fixture = pipeProcess(null, 42);
            const exit = scope.assert.rejects(async function () {
                return await fixture.child.exit;
            }, { exact: error });
            if (scope.parameters === 'input') {
                fixture.stdin.emit('error', error);
            } else {
                fixture.events.emit('error', error);
            }
            fixture.events.emit('close');
            await Promise.all([ exit, fixture.child.closed ]);
            return scope.assert.collect();
        }
    }),
    test('propagates write failures to the writer and the exit', async function (scope) {
        const error = new Error('write');
        const fixture = pipeProcess(error, 42);
        const exit = scope.assert.rejects(async function () {
            return await fixture.child.exit;
        }, { exact: error });
        await scope.assert.rejects(async function () {
            await fixture.child.write('input');
        }, { exact: error });
        fixture.events.emit('close');
        await Promise.all([ exit, fixture.child.closed ]);
        return scope.assert.collect();
    }),
    test(
        'propagates synchronous launcher failures before creating pending observations',
        function (scope) {
            const error = new Error('spawn failed');
            scope.assert.throws(function () {
                launchPipeProcess(processLaunch('pipes'), {
                    usage: recordUsage().observation,
                    now() {
                        return 0n;
                    },
                    spawn() {
                        throw error;
                    }
                });
            }, { exact: error });
            scope.assert.throws(function () {
                launchTerminalProcess(processLaunch('pty'), {
                    usage: recordUsage().observation,
                    now() {
                        return 0n;
                    },
                    spawn() {
                        throw error;
                    }
                });
            }, { exact: error });
            return scope.assert.collect();
        }
    ),
    table({
        title: 'captures terminal output and exit signals',
        cases: [ undefined, 0, 15 ] as const,
        caseTitle: String,
        async test(scope) {
            const fixture = terminalProcess();
            fixture.data('ready');
            await fixture.child.write('answer');
            fixture.child.resize(90, 30);
            fixture.exit(7, scope.parameters);
            scope.assert.deepEqual(await fixture.child.exit, {
                code: scope.parameters === 15 ? null : 7,
                signal: scope.parameters === 15 ? '15' : null,
                time: 1234n,
                usage: fixtureUsage
            });
            await fixture.child.closed;
            scope.assert.partialDeepEqual(
                { calls: fixture.calls, output: fixture.output.snapshot() },
                { calls: [ 'write:answer', 'resize:90:30' ], output: { terminal: { text: 'ready' } } }
            );
            scope.assert.throws(function () {
                fixture.child.closeInput();
            }, { message: 'PTY commands cannot close only their input.' });
            return scope.assert.collect();
        }
    }),
    test('rejects pipe input at the terminal boundary', function (scope) {
        scope.assert.throws(function () {
            launchTerminalProcess(processLaunch('pipes'), {
                usage: recordUsage().observation,
                now() {
                    return 0n;
                },
                spawn() {
                    throw new Error('must not spawn');
                }
            });
        }, { message: 'Terminal execution requires PTY options.' });
        return scope.assert.collect();
    }),
    test('signals the process group and ignores a missing process', function (scope) {
        const sent: unknown[] = [];
        function send(pid: number, signal: string): void {
            sent.push({ pid, signal });
        }
        sendProcessGroupSignal(null, 'SIGTERM', send);
        sendProcessGroupSignal(42, 'SIGKILL', send);
        scope.assert.deepEqual(sent, [ { pid: -42, signal: 'SIGKILL' } ]);
        sendProcessGroupSignal(42, 'SIGTERM', function () {
            throw Object.assign(new Error('gone'), { code: 'ESRCH' });
        });
        return scope.assert.collect();
    }),
    table({
        title: 'preserves signal failures',
        cases: [ new Error('permission'), 'invalid' ] as const,
        caseTitle: String,
        test(scope) {
            const error = scope.parameters;

            scope.assert.throws(function () {
                sendProcessGroupSignal(42, 'SIGTERM', function () {
                    testDouble.throws<() => void>(error)();
                });
            }, { exact: error });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'owns process shutdown',
        cases: [ 'graceful', 'deadline', 'error', 'close-error' ] as const,
        caseTitle(kind) {
            return kind;
        },
        async test(scope) {
            const calls: string[] = [];
            const error = new Error('shutdown failure');
            let deadlines = 0;
            const pending = stopProcessChild(stoppedProcess(42), {
                signal(pid, signal) {
                    calls.push(`${pid}:${signal}`);
                },
                async deadline(value, milliseconds, message) {
                    deadlines += 1;
                    calls.push(`deadline:${milliseconds}:${message}`);
                    const isDeadlineParameters = scope.parameters === 'deadline';
                    if (isDeadlineParameters && deadlines === 1) {
                        throw new ProcessDeadlineError('late', {});
                    }
                    if (deadlines === { graceful: 0, deadline: 0, error: 1, 'close-error': 2 }[scope.parameters]) {
                        throw error;
                    }
                    return await value;
                }
            });
            const [ shutdown ] = await Promise.allSettled([ pending ]);
            const fails = scope.parameters === 'error' || scope.parameters === 'close-error';
            scope.assert.equal(shutdown.status === 'rejected' ? shutdown.reason : null, fails ? error : null);
            scope.assert.equal(deadlines, scope.parameters === 'error' ? 1 : 2);
            scope.assert.deepEqual(
                calls.filter(function (value) {
                    return !value.startsWith('deadline');
                }),
                [ '42:SIGTERM', '42:SIGKILL' ]
            );
            return scope.assert.collect();
        }
    })
]);
