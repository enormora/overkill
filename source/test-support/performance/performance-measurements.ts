import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
    processMeasurement,
    timelineMeasurement,
    type BenchmarkMetrics,
    type MeasuredProcess,
    type ProcessMeasurementStrategy,
    type ProcessSample
} from '@overkill-dev/test/bench';
import type { PerformanceCase } from '../../benchmarks/performance-cases.ts';
import {
    cliArguments,
    command,
    commandOutput,
    terminalMarker,
    verifyCommandOutput
} from './performance-commands.ts';
import { reading, readCommandUsage, readWarmBatch } from './performance-process-evidence.ts';
import { performanceEnvironment as environment, type PreparedProject } from './performance-project.ts';

type MeasurementContext = { readonly sample: ProcessSample; };
type MeasureCase = (context: MeasurementContext, spec: PreparedProject) => Promise<BenchmarkMetrics>;

export type ScenarioMeasurement = {
    readonly strategy: ProcessMeasurementStrategy;
    readonly metrics: readonly string[];
    readonly diagnosticMetrics: readonly string[];
    readonly measureCase: MeasureCase;
};

const commandMeasurement = processMeasurement({ instrumentation: 'off' });
const usageCollector = 'reaped-command-usage-v1';
const treeCollector = 'sampled-process-tree-rss-v1';
const terminalMetrics = [
    'startupMilliseconds',
    'durationMicroseconds',
    'processCpuTotalMicroseconds',
    'processMaximumResidentSetBytes'
] as const;
const terminalDiagnostics = [ 'firstOutputMilliseconds', 'outputBytes' ] as const;
const dotColumns = 24;
const lineColumns = 80;
const terminalRows = 24;

function verifyTerminalOutput(result: MeasuredProcess, expectedDisplay: string): void {
    const { output } = result.value;
    if (output.kind !== 'terminal' || output.terminal.truncated) {
        throw new Error('Incomplete terminal output');
    }
    const text = output.terminal.text.replaceAll('\r\n', '\n');
    const completions = text.split('\n').filter(function isCompletion(line) {
        return line === 'overkill-work-complete';
    });
    if (completions.length !== 1 || !text.includes(expectedDisplay)) {
        throw new Error(`Unexpected terminal benchmark output: ${text}`);
    }
}

async function measureTerminal(context: MeasurementContext, spec: PreparedProject): Promise<BenchmarkMetrics> {
    const { sample } = context;
    const caseCount = spec.files * spec.suitesPerFile * spec.casesPerSuite;
    const dot = spec.workload === 'report-dot-pty';
    const columns = dot ? dotColumns : lineColumns;
    const firstProgress = dot ? '✔' : `] 1/${caseCount} failed=0`;
    const laterProgress = dot ? '✔'.repeat(columns) : `] ${caseCount}/${caseCount} failed=0`;
    const result = await sample.process({
        command: [ process.execPath, ...cliArguments(spec) ],
        cwd: spec.directory,
        env: { ...environment, NO_COLOR: '1' },
        io: { kind: 'pty', name: 'xterm-256color', columns, rows: terminalRows },
        completion: {
            kind: 'exit',
            readiness: terminalMarker(firstProgress),
            steps: [ { kind: 'expect', marker: terminalMarker(laterProgress) } ],
            expectedExitCodes: [ 0 ]
        }
    });
    verifyTerminalOutput(result, dot ? `${laterProgress}\n${'✔'.repeat(caseCount - columns)}\n` : '\u{1B}[2K');
    return Object.fromEntries([ ...terminalMetrics, ...terminalDiagnostics ].map(function (metric) {
        return [ metric, result.metrics[metric] ];
    }));
}

export const terminalMeasurement: ScenarioMeasurement = {
    strategy: timelineMeasurement(processMeasurement({ instrumentation: 'node' }), { maximumEvents: 512 }),
    metrics: terminalMetrics,
    diagnosticMetrics: terminalDiagnostics,
    measureCase: measureTerminal
};

type Usage = Awaited<ReturnType<typeof readCommandUsage>>;

function processTreeMemory(usage: Usage): BenchmarkMetrics {
    if (usage.sampledResidentBytes <= 0) {
        throw new Error('Expected a positive sampled resident set size.');
    }
    return { sampledResidentBytes: reading(usage.sampledResidentBytes, 'bytes', treeCollector) };
}

function combinedCpu(usage: Usage): BenchmarkMetrics {
    return {
        cpuMicroseconds: reading(usage.userMicroseconds + usage.systemMicroseconds, 'microseconds', usageCollector)
    };
}

async function measureRecursiveTypes(
    context: MeasurementContext,
    spec: PreparedProject,
    directory: string
): Promise<BenchmarkMetrics> {
    const { sample } = context;
    const usagePath = join(directory, 'usage.json');
    const result = await command(
        sample,
        [ spec.launcher, usagePath, '--sample-resident', process.execPath, ...cliArguments(spec) ],
        spec.directory,
        { ...environment, TMPDIR: directory, NO_COLOR: '1' }
    );
    const output = commandOutput(result, 0);
    verifyCommandOutput(spec, output);
    const usage = await readCommandUsage(usagePath);
    return {
        wallMicroseconds: result.metrics.durationMicroseconds,
        ...combinedCpu(usage),
        ...processTreeMemory(usage)
    };
}

export const recursiveTypeMeasurement: ScenarioMeasurement = {
    strategy: commandMeasurement,
    metrics: [ 'wallMicroseconds', 'cpuMicroseconds', 'sampledResidentBytes' ],
    diagnosticMetrics: [],
    async measureCase(context, spec) {
        const temp = await mkdtemp(join(spec.directory, 'cold-'));
        try {
            return await measureRecursiveTypes(context, spec, temp);
        } finally {
            await rm(temp, { recursive: true, force: true });
        }
    }
};

function executionCommand(spec: PreparedProject, warmPath: string): readonly string[] {
    const driver = join(spec.directory, 'consumer-driver.mjs');
    const args = spec.workload === 'repeated' ? [ '--expose-gc', driver, warmPath ] : [ driver ];
    return spec.route === 'cli'
        ? cliArguments(spec)
        : [ '--disable-warning=PERM0004', ...args ];
}

async function observeExecution(
    context: MeasurementContext,
    spec: PreparedProject,
    directory: string
): Promise<BenchmarkMetrics> {
    const { sample } = context;
    const resident = spec.workload === 'resident';
    const usagePath = join(directory, 'usage.json');
    const warmPath = join(directory, 'warm-batch.json');
    const result = await command(
        sample,
        [
            spec.launcher,
            usagePath,
            ...resident ? [ '--sample-resident' ] : [],
            process.execPath,
            ...executionCommand(spec, warmPath)
        ],
        spec.directory,
        environment
    );
    const output = commandOutput(result, spec.workload.endsWith('-failure') ? 1 : 0);
    verifyCommandOutput(spec, output);
    const usage = await readCommandUsage(usagePath);
    return resident ? processTreeMemory(usage) : {
        wallMicroseconds: result.metrics.durationMicroseconds,
        ...combinedCpu(usage),
        peakResidentBytes: reading(usage.peakResidentBytes, 'bytes', usageCollector),
        userMicroseconds: reading(usage.userMicroseconds, 'microseconds', usageCollector),
        systemMicroseconds: reading(usage.systemMicroseconds, 'microseconds', usageCollector),
        stdoutBytes: reading(output.stdout.bytes, 'bytes', 'process-output-v1'),
        ...spec.workload === 'repeated' ? await readWarmBatch(warmPath) : {}
    };
}

async function measureExecution(context: MeasurementContext, spec: PreparedProject): Promise<BenchmarkMetrics> {
    const directory = await mkdtemp(join(spec.directory, 'sample-'));
    try {
        return await observeExecution(context, spec, directory);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

export function executionMeasurement(workload: PerformanceCase['workload']): ScenarioMeasurement {
    const resident = workload === 'resident';
    const metrics = resident
        ? [ 'sampledResidentBytes' ]
        : [ 'wallMicroseconds', 'cpuMicroseconds', 'peakResidentBytes' ];
    if (workload === 'repeated') {
        metrics.push('warmWallMicroseconds', 'warmCpuMicroseconds', 'retainedObjectBytes');
    }
    return {
        strategy: commandMeasurement,
        metrics,
        diagnosticMetrics: resident ? [] : [ 'userMicroseconds', 'systemMicroseconds', 'stdoutBytes' ],
        measureCase: measureExecution
    };
}
