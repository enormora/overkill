import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    availableMetric,
    benchmark,
    defaultSamplingPolicy,
    processMeasurement,
    rawMeasurement,
    workload,
    type BenchmarkMetrics,
    type ProcessSample
} from '@overkill-dev/test/bench';

const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
const adapter = new URL(
    `../packages/stryker-runner/stryker-runner.entry-point.${extension}`,
    import.meta.url
);
const driver = `
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
const [adapter, role, evidencePath] = process.argv.slice(1);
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
await writeFile(evidencePath, String(user + system), { flag: 'wx' });
`;

const startupStatistic = { kind: 'observed-maximum' } as const;
const sourceCpuLimits = { coordinator: 1_100_000, worker: 780_000 } as const;
const samples = 5;

async function measureAdapterImport(
    sample: ProcessSample,
    role: string,
    evidencePath: string
): Promise<BenchmarkMetrics> {
    const { value: { output } } = await sample.process({
        command: [ process.execPath, '--input-type=module', '--eval', driver, adapter.href, role, evidencePath ],
        cwd: process.cwd(),
        env: { NODE_DISABLE_COMPILE_CACHE: '1' },
        io: { kind: 'pipes' },
        completion: { kind: 'exit', readiness: null, steps: [], expectedExitCodes: [ 0 ] }
    });
    if (output.kind !== 'pipes' || output.stdout.bytes !== 0 || output.stderr.bytes !== 0) {
        throw new Error('Expected the Stryker adapter to load silently.');
    }
    const adapterCpuMicroseconds = Number(await readFile(evidencePath, 'utf8'));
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
}

export const testNode = benchmark('loads the Stryker adapter without starting test execution', {
    kind: 'startup',
    workloads: [ workload('coordinator', { role: 'coordinator' }), workload('worker', { role: 'worker' }) ],
    measurement: rawMeasurement(processMeasurement({ instrumentation: 'off' })),
    async measure({ sample, workload: selected }) {
        const { role } = selected.parameters;
        const directory = await mkdtemp(join(tmpdir(), 'overkill-adapter-import-'));
        try {
            return await measureAdapterImport(sample, role, join(directory, 'cpu.txt'));
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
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
