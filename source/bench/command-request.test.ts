import { suite, test } from '@overkill-dev/test';
import { processRequestForCommand } from './command-request.ts';

export const testNode = suite('command request', [
    test('runs a bare command with pipes, inherited environment, and the current directory', function (scope) {
        scope.assert.deepEqual(processRequestForCommand({ command: 'tool' }), {
            command: [ 'tool' ],
            cwd: '.',
            env: null,
            io: { kind: 'pipes' },
            completion: { kind: 'exit' }
        });
        return scope.assert.collect();
    }),
    test('passes every requested setting to the process', function (scope) {
        const request = processRequestForCommand({
            command: 'tool',
            arguments: [ 'run', '--quiet' ],
            workingDirectory: '/project',
            environment: { MODE: 'test' },
            completion: { kind: 'exit', expectedExitCodes: [ 1 ] }
        });
        scope.assert.deepEqual(request, {
            command: [ 'tool', 'run', '--quiet' ],
            cwd: '/project',
            env: { MODE: 'test' },
            io: { kind: 'pipes' },
            completion: { kind: 'exit', expectedExitCodes: [ 1 ] }
        });
        return scope.assert.collect();
    }),
    test('keeps the requested terminal', function (scope) {
        const terminal = { kind: 'pty', name: 'xterm', columns: 80, rows: 24 } as const;
        scope.assert.deepEqual(processRequestForCommand({ command: 'tool', io: terminal }), {
            command: [ 'tool' ],
            cwd: '.',
            env: null,
            io: terminal,
            completion: { kind: 'exit' }
        });
        return scope.assert.collect();
    })
]);
