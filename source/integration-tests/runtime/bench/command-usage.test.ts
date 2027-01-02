import { suite, table, test } from '@overkill-dev/test';
import type { MetricReading } from '../../../engine/benchmark-metrics.ts';
import type { CommandUsageReadings } from '../../../bench/command-usage.ts';
import type { ProcessRequest } from '../../../bench/process-command.ts';
import { processMeasurement } from '../../../bench/process-measurement.ts';
import { createProcessSamplingSession, type ProcessSamplingSession } from '../../../bench/process-sampling.ts';

const busyMicroseconds = 200_000;
const allocatedBytes = 209_715_200;
const busy = `const start = process.cpuUsage();
while (process.cpuUsage(start).user < ${busyMicroseconds});`;
const nested = `require('node:child_process').spawnSync(process.execPath, [ '-e', ${JSON.stringify(busy)} ]);`;
const workers = `const { Worker } = require('node:worker_threads');
new Worker(${JSON.stringify(busy)}, { eval: true });
new Worker(${JSON.stringify(busy)}, { eval: true });`;
const abandoned = `require('node:child_process')
    .spawn(process.execPath, [ '-e', 'setTimeout(() => {}, 60_000)' ], { stdio: 'ignore' }).unref();`;

async function measureCommand(session: ProcessSamplingSession, request: ProcessRequest): Promise<CommandUsageReadings> {
    const command = session.sample('measured');
    try {
        const measured = await command.sample.process(request);
        return measured.metrics;
    } finally {
        await command.dispose();
    }
}

async function withProcessSession<Value>(
    signal: AbortSignal,
    measure: (session: ProcessSamplingSession) => Promise<Value>
): Promise<Value> {
    const session = createProcessSamplingSession(processMeasurement({ instrumentation: 'off' }), signal);
    try {
        return await measure(session);
    } finally {
        await session.dispose();
    }
}

async function measureUsage(signal: AbortSignal, request: ProcessRequest): Promise<CommandUsageReadings> {
    return await withProcessSession(signal, async function measureOnce(session) {
        return await measureCommand(session, request);
    });
}

function program(command: readonly [string, ...string[]]): ProcessRequest {
    return { command, cwd: '.', env: null, io: { kind: 'pipes' }, completion: { kind: 'exit' } };
}

function nodeProgram(source: string): ProcessRequest {
    return program([ process.execPath, '-e', source ]);
}

function readingValue(reading: MetricReading): number {
    if (reading.availability === 'unavailable') {
        throw new Error(reading.reason);
    }
    return reading.value;
}

export const testNode = suite('command usage from the operating system', [
    table({
        title: 'counts the CPU time of everything a command finished',
        cases: [
            { name: 'its own work', source: busy, minimum: busyMicroseconds },
            { name: 'a child process', source: nested, minimum: busyMicroseconds },
            { name: 'two workers', source: workers, minimum: 2 * busyMicroseconds }
        ],
        caseTitle(scenario) {
            return scenario.name;
        },
        async test(scope) {
            const { source, minimum } = scope.parameters;
            const metrics = await measureUsage(scope.signal, nodeProgram(source));
            scope.assert.greaterThanOrEqual(readingValue(metrics.cpuTotalMicroseconds), minimum);
            return scope.assert.collect();
        }
    }),
    test('reports the peak memory of the command', async function (scope) {
        const metrics = await measureUsage(scope.signal, nodeProgram(`Buffer.alloc(${allocatedBytes}, 1);`));
        scope.assert.greaterThanOrEqual(readingValue(metrics.peakResidentSetBytes), allocatedBytes);
        return scope.assert.collect();
    }),
    test('reports usage of a command in a terminal', async function (scope) {
        const metrics = await measureUsage(scope.signal, {
            ...nodeProgram(busy),
            io: { kind: 'pty', name: 'xterm', columns: 80, rows: 24 },
            completion: { kind: 'exit' }
        });
        scope.assert.greaterThanOrEqual(readingValue(metrics.cpuTotalMicroseconds), busyMicroseconds);
        return scope.assert.collect();
    }),
    test('never carries the peak of one command into the next', async function (scope) {
        const { peakResidentSetBytes } = await withProcessSession(scope.signal, async function measureTwice(session) {
            await measureCommand(session, nodeProgram(`Buffer.alloc(${allocatedBytes}, 1);`));
            return await measureCommand(session, program([ '/bin/sh', '-c', ':' ]));
        });
        const reported = peakResidentSetBytes.availability === 'available' ? peakResidentSetBytes.value : 0;
        scope.assert.lessThan(reported, allocatedBytes);
        return scope.assert.collect();
    }),
    test('withholds usage while a started process is still running', async function (scope) {
        const metrics = await measureUsage(scope.signal, nodeProgram(abandoned));
        scope.assert.partialDeepEqual<unknown, unknown>(metrics.cpuTotalMicroseconds, {
            availability: 'unavailable',
            reason: 'The command left processes running when it exited.'
        });
        return scope.assert.collect();
    }),
    test('withholds usage of a command that is measured while it runs', async function (scope) {
        const metrics = await measureUsage(scope.signal, {
            ...nodeProgram("console.log('ready'); setTimeout(() => {}, 60_000);"),
            io: { kind: 'pipes' },
            completion: { kind: 'ready', marker: { stream: 'stdout', text: 'ready' } }
        });
        scope.assert.partialDeepEqual<unknown, unknown>(metrics.cpuTotalMicroseconds, {
            availability: 'unavailable',
            reason: 'The command was still running when the measurement ended.'
        });
        return scope.assert.collect();
    })
]);
