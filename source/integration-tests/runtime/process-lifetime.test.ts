import { suite, test } from '@overkill-dev/test';

import { createProcessSamplingSession } from '../../bench/process-sampling.ts';
import { processMeasurement } from '../../bench/process-measurement.ts';
import type { ProcessRequest } from '../../bench/process-command.ts';

const request: ProcessRequest = {
    command: [
        process.execPath,
        '--disable-warning=PERM0004',
        '-e',
        'process.stdout.write("Ready");setInterval(()=>{},1000)'
    ],
    cwd: process.cwd(),
    env: null,
    io: { kind: 'pipes' },
    completion: { kind: 'ready', marker: { stream: 'stdout', text: 'Ready' } }
};

export const testNode = suite('process sample lifetime', [
    test('rejects missing regions and calls after disposal', async function (scope) {
        const session = createProcessSamplingSession(processMeasurement({ instrumentation: 'off' }), scope.signal);
        const invocation = session.sample('measured');
        scope.assert.throws(invocation.ensureMeasured, {
            message: 'Each process sample must await exactly one complete process region.'
        });
        await invocation.dispose();
        await scope.assert.rejects(async function () {
            return await invocation.sample.process(request);
        }, { message: 'Each process sample must await exactly one process region.' });
        await session.dispose();
        return scope.assert.collect();
    }),
    test('rejects repeated regions even when the body catches the error', async function (scope) {
        const session = createProcessSamplingSession(processMeasurement({ instrumentation: 'off' }), scope.signal);
        const invocation = session.sample('measured');
        const measured = await invocation.sample.process(request);
        scope.assert.equal(measured.value.completion.kind, 'ready');
        await scope.assert.rejects(async function () {
            return await invocation.sample.process(request);
        }, { message: 'Each process sample must await exactly one process region.' });
        scope.assert.throws(invocation.ensureMeasured, {
            message: 'Each process sample must await exactly one complete process region.'
        });
        await invocation.dispose();
        await session.dispose();
        return scope.assert.collect();
    }),
    test('cancels an unfinished region before closing its helper', async function (scope) {
        const session = createProcessSamplingSession(processMeasurement({ instrumentation: 'off' }), scope.signal);
        const invocation = session.sample('measured');
        const pending = invocation.sample.process({
            ...request,
            completion: { kind: 'ready', marker: { stream: 'stdout', text: 'Never' } }
        });
        const rejected = scope.assert.rejects(async function () {
            return await pending;
        }, { message: 'Process sample was not awaited.' });
        scope.assert.throws(invocation.ensureMeasured, {
            message: 'Each process sample must await exactly one complete process region.'
        });
        await invocation.dispose();
        await rejected;
        await session.dispose();
        return scope.assert.collect();
    })
]);
