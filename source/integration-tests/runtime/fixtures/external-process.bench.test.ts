import { commandBenchmark, suite, defaultSamplingPolicy } from '../../../packages/bench/bench.entry-point.ts';

const options = {
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
    lifecycle: { garbageCollection: 'off', warmupSamples: 1, cooldown: { mode: 'off' } }
} as const;
const budgets = {
    durationMicroseconds: { maximum: 60_000_000, statistic: { kind: 'observed-maximum' } }
} as const;

const terminalProgram = `
process.stdin.on('data', function reply() {
    if (process.stdout.columns !== 100 || process.stdout.rows !== 30) {
        process.stdout.once('resize', reply);
        return;
    }
    process.stdout.write('Reply ' + process.stdout.columns + ' ' + process.stdout.rows + '\\n');
});
process.stdout.write('Ready ' + process.stdin.isTTY + ' ' + process.stdout.columns + ' ' + process.stdout.rows + '\\n');
`;

export const testNode = suite('external process benchmarks', [
    commandBenchmark({
        title: 'pipe child probe',
        instrumentation: 'node',
        ...options,
        budgets,
        diagnosticMetrics: [ 'outputBytes' ],
        async run(context) {
            const run = await context.measure({
                command: process.execPath,
                arguments: [
                    '--disable-warning=PERM0004',
                    '-e',
                    'process.stdout.write(String(process.pid)); process.stderr.write("diagnostic"); process.exit(0)'
                ]
            });
            return { durationMicroseconds: run.metrics.durationMicroseconds, outputBytes: run.metrics.outputBytes };
        }
    }),
    commandBenchmark({
        title: 'terminal interaction',
        instrumentation: 'node',
        ...options,
        budgets,
        diagnosticMetrics: [ 'startupMilliseconds' ],
        async run(context) {
            const run = await context.measure({
                command: process.execPath,
                arguments: [ '--disable-warning=PERM0004', '-e', terminalProgram ],
                io: { kind: 'pty', name: 'xterm-256color', columns: 80, rows: 24 },
                completion: {
                    kind: 'interaction',
                    readiness: { stream: 'terminal', text: 'Ready true 80 24' },
                    steps: [
                        { kind: 'expect', marker: { stream: 'terminal', text: 'Ready true 80 24' } },
                        { kind: 'resize', columns: 100, rows: 30 },
                        {
                            kind: 'interaction',
                            name: 'reply',
                            input: 'hello\r',
                            marker: { stream: 'terminal', text: 'Reply 100 30' }
                        }
                    ]
                }
            });
            return {
                durationMicroseconds: run.metrics.durationMicroseconds,
                startupMilliseconds: run.metrics.startupMilliseconds
            };
        }
    })
]);
