import { suite, test } from '@overkill-dev/test';
import { trackWorkerChildProcesses, type WorkerChildProcessReport } from './worker-child-processes.ts';

function report(worker: number, pid: number, state: WorkerChildProcessReport['state']): WorkerChildProcessReport {
    return { kind: 'overkill-worker-child-process', worker, pid, state };
}

export const testNode = suite('worker child processes', [
    test('end with the worker that started them', function (scope) {
        const killed: number[] = [];
        const children = trackWorkerChildProcesses(function kill(pid) {
            killed.push(pid);
        });
        const reports = [
            report(1, 11, 'started'),
            report(1, 12, 'started'),
            report(1, 12, 'exited'),
            report(2, 21, 'started'),
            { kind: 'unrelated', pid: 99 }
        ];
        reports.forEach(children.receive);
        scope.assert.deepEqual(children.terminate(1), []);
        scope.assert.deepEqual(children.terminate(1), []);
        scope.assert.deepEqual(killed, [ 11 ]);
        return scope.assert.collect();
    }),
    test('report a child that cannot be stopped but ignore one that already ended', function (scope) {
        const children = trackWorkerChildProcesses(function kill(pid) {
            throw Object.assign(new Error('kill failed'), { code: pid === 11 ? 'ESRCH' : 'EPERM' });
        });
        children.receive(report(1, 11, 'started'));
        children.receive(report(1, 12, 'started'));
        const errors = children.terminate(1);
        scope.assert.deepEqual(
            errors.map(function toMessage({ message, subtype }) {
                return { message, subtype };
            }),
            [ { message: 'Child process 12 could not be stopped after its worker ended.', subtype: 'crash' } ]
        );
        return scope.assert.collect();
    })
]);
