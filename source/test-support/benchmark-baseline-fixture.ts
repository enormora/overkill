import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { posix as path } from 'node:path';
import type { TestScope } from '@overkill-dev/test';
import type {
    BenchmarkExecution,
    normalizeConfig,
    RunCommand,
    RunOrchestrator
} from '../packages/run/run.entry-point.ts';
import type { PerformanceBaselineAdapter } from '../baselines/performance-adapter.ts';
import type { createBenchmarkCommands } from '../run/benchmark-commands.ts';
import type { BenchmarkCommandDependencies } from '../run/benchmark-command-policy.ts';
import type { CommandLineBenchmarkCommands } from '../run/command-line-command.ts';
import { defaultRunRequest } from './run-command-factory.ts';
import { integrationFixturePath, integrationFixtureUrl, integrationSdkBuild } from './integration-sdk-build.ts';

type BenchmarkFixtureModule = {
    readonly normalizeConfig: typeof normalizeConfig;
    readonly orchestrator: RunOrchestrator;
};
const compiledRunner = integrationSdkBuild === null ? null : new URL('run/run.entry-point.js', integrationSdkBuild);
const runner = compiledRunner === null
    ? await import('../packages/run/run.entry-point.ts')
    : await import(compiledRunner.href) as BenchmarkFixtureModule;
export const benchmarkFixtureRunner = runner.orchestrator;
export const normalizeBenchmarkFixtureConfig = runner.normalizeConfig;

export async function createCheckoutBenchmarkCommands(
    config: RunCommand['config'],
    orchestrator: RunOrchestrator,
    createDefaultReporter: BenchmarkCommandDependencies['createDefaultReporter']
): Promise<CommandLineBenchmarkCommands> {
    const compiledCommands = integrationSdkBuild === null
        ? null
        : new URL('../run/benchmark-commands.js', integrationSdkBuild);
    const commands = compiledCommands === null
        ? await import('../run/benchmark-commands.ts')
        : await import(compiledCommands.href) as { readonly createBenchmarkCommands: typeof createBenchmarkCommands; };
    return commands.createBenchmarkCommands({
        createDefaultReporter,
        orchestrator,
        async loadConfig() {
            return { ...config, configPath: null };
        }
    });
}

function benchmarkFixtureSource(name: string): string {
    return `source/integration-tests/runtime/fixtures/${name}.bench.test.ts`;
}

export function benchmarkFixtureFile(name: string): string {
    return integrationFixturePath(benchmarkFixtureSource(name));
}

export function benchmarkFixtureUrl(name: string): URL {
    return integrationFixtureUrl(benchmarkFixtureSource(name));
}

export const performanceBaselineFixtureFile = benchmarkFixtureFile('performance-baselines');
export const benchmarkWorkloadFixtureFile = benchmarkFixtureFile('workloads');
export type BaselineFixture = {
    readonly command: RunCommand;
    readonly directory: string;
    readonly setOffset: (offset: number) => void;
};
export type BaselineWorkflow = BaselineFixture & { readonly runner: RunOrchestrator; };

export async function createBaselineWorkflowRunner(): Promise<RunOrchestrator> {
    const url = integrationFixtureUrl('source/test-support/benchmark-baseline-workflow.ts');
    const { createBenchmarkWorkflowRunner } = await import(url.href) as {
        readonly createBenchmarkWorkflowRunner: () => RunOrchestrator;
    };
    return createBenchmarkWorkflowRunner();
}

type BaselineArtifactPayload = Parameters<PerformanceBaselineAdapter['observe']>[0]['artifacts'][number]['payload'];

function durationValue(payload: BaselineArtifactPayload): number | null {
    if (payload.kind !== 'runtime-attachment' || payload.name !== 'duration') {
        return null;
    }
    const { content } = payload;
    return content.kind === 'json' && typeof content.value === 'number' ? content.value : null;
}

export function durationAdapter(readOffset: () => number): PerformanceBaselineAdapter {
    return {
        id: 'duration',
        observe({ artifacts }) {
            for (const artifact of artifacts) {
                const value = durationValue(artifact.payload);
                if (value !== null) {
                    return { kind: 'observed', value: value + readOffset() };
                }
            }
            return { kind: 'missing', reason: 'Duration observation missing.' };
        },
        propose({ actual }) {
            return actual.value;
        },
        compare({ actual, expected }) {
            return actual.value === expected.value
                ? { kind: 'match' }
                : {
                    kind: 'mismatch',
                    diagnostics: [ { actual: actual.value, expected: expected.value, summary: 'Duration changed.' } ]
                };
        }
    };
}

export async function createBenchmarkBaselineFixture(
    cleanup: TestScope['cleanup'],
    execution: BenchmarkExecution
): Promise<BaselineFixture> {
    await mkdir('target', { recursive: true });
    const directory = await mkdtemp('target/performance-baselines-');
    cleanup(async function removeFixture() {
        await rm(directory, { recursive: true, force: true });
    });
    let offset = 0;
    const config = normalizeBenchmarkFixtureConfig({
        runtimeStateDir: path.join(directory, 'runtime'),
        profiles: {
            startup: {
                testFamily: 'benchmark',
                timeouts: { collectionMilliseconds: 30_000 },
                files: { include: [ performanceBaselineFixtureFile ] },
                baselines: {
                    directory: path.join(directory, 'baselines'),
                    adapters: [ durationAdapter(function () {
                        return offset;
                    }) ]
                }
            }
        }
    });
    const profile = config.profiles.startup;
    if (profile?.testFamily !== 'benchmark') {
        throw new Error('Missing benchmark profile.');
    }
    const configured = { ...config, reporters: [], profiles: { startup: { ...profile, execution } } };
    return {
        directory,
        setOffset(value) {
            offset = value;
        },
        command: {
            config: configured,
            cwd: process.cwd(),
            engine: { kind: 'default' },
            request: defaultRunRequest({ profile: 'startup' })
        }
    };
}

export async function createBenchmarkBaselineWorkflow(
    cleanup: TestScope['cleanup'],
    execution: BenchmarkExecution
): Promise<BaselineWorkflow> {
    const fixture = await createBenchmarkBaselineFixture(cleanup, execution);
    return { ...fixture, runner: await createBaselineWorkflowRunner() };
}

export async function readBaselineContents(fixtureData: BaselineFixture): Promise<readonly string[]> {
    const entries = await benchmarkFixtureRunner.bench.baseline.list({
        ...fixtureData.command,
        request: { paths: [], profile: 'startup' }
    });
    return await Promise.all(entries.map(async function readEntry(entry) {
        return await readFile(entry.path, 'utf8');
    }));
}
