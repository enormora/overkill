import {
    availableMetric,
    benchmark,
    defaultSamplingPolicy,
    processMeasurement,
    rawMeasurement,
    workload
} from '@overkill-dev/test/bench';

const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
const adapter = new URL(
    `../../../../packages/stryker-runner/stryker-runner.entry-point.${extension}`,
    import.meta.url
);
const driver = `
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
const [adapter, role] = process.argv.slice(1);
if (role === 'worker') process.env.STRYKER_MUTATOR_WORKER = '1';
let loadedExecution = false;
const observer = registerHooks({
    load(url, context, next) {
        loadedExecution ||= /[/](?:run-orchestrator[.]entry-point|replay-wire-schema)[.](?:js|ts)$/u.test(url);
        return next(url, context);
    }
});
const started = process.cpuUsage();
const { strykerPlugins, strykerValidationSchema } = await import(adapter);
const { user, system } = process.cpuUsage(started);
observer.deregister();
assert.equal(loadedExecution, false);
assert.equal(strykerPlugins.length, 1);
assert.equal(strykerPlugins[0].name, 'overkill');
const endpoint = strykerValidationSchema.properties.overkillCampaign.default;
assert.equal(endpoint === undefined, role === 'worker');
process.stdout.write(String(user + system));
`;

const startupStatistic = { kind: 'observed-maximum' } as const;
const sourceCpuLimits = { coordinator: 1_100_000, worker: 780_000 } as const;
const samples = 5;

export const testNode = benchmark('loads the Stryker adapter without starting test execution', {
    kind: 'startup',
    workloads: [ workload('coordinator', { role: 'coordinator' }), workload('worker', { role: 'worker' }) ],
    measurement: rawMeasurement(processMeasurement({ instrumentation: 'off' })),
    async measure({ sample, workload }) {
        const run = await sample.process({
            command: [ process.execPath, '--input-type=module', '--eval', driver, adapter.href, workload.parameters.role ],
            cwd: process.cwd(),
            env: { NODE_DISABLE_COMPILE_CACHE: '1' },
            io: { kind: 'pipes' },
            completion: { kind: 'exit', readiness: null, steps: [], expectedExitCodes: [ 0 ] }
        });
        const output = run.value.output;
        if (output.kind !== 'pipes' || output.stdout.truncated || output.stderr.bytes !== 0) {
            throw new Error('Expected the Stryker adapter startup CPU reading.');
        }
        const adapterCpuMicroseconds = Number(output.stdout.text);
        if (!Number.isSafeInteger(adapterCpuMicroseconds) || adapterCpuMicroseconds <= 0) {
            throw new Error('Invalid Stryker adapter startup CPU reading.');
        }
        return {
            adapterCpuMicroseconds: availableMetric(adapterCpuMicroseconds, {
                collector: 'node-process-cpu',
                scope: 'process',
                unit: 'microseconds'
            })
        };
    },
    diagnosticMetrics: [],
    budgets: {
        coordinator: { adapterCpuMicroseconds: { maximum: sourceCpuLimits.coordinator, statistic: startupStatistic } },
        worker: { adapterCpuMicroseconds: { maximum: sourceCpuLimits.worker, statistic: startupStatistic } }
    }
}, {
    annotations: {},
    controls: { timeoutMilliseconds: 360_000 },
    lifecycle: { garbageCollection: 'off', warmupSamples: 0, cooldown: { mode: 'off' } },
    sampling: { ...defaultSamplingPolicy, minimumSamples: samples, maximumSamples: samples }
});
