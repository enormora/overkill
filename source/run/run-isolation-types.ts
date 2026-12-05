import type { IsolatedRunCollectionSource } from './run-isolated-command.ts';
import type { ResolvedRunInput } from './run-input-resolution.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { RunRecordSession } from './run-record.ts';
import type { RunResultSession } from './run-support.ts';
import type { RunTimingMeasurement } from './run-timing-collection.ts';
import type { ResolvedRun, RunCommand } from './run-types.ts';

type RunResult = Awaited<ReturnType<RunOrchestratorDependencies['execute']>>;
export type IsolatedRunResolution = Promise<ResolvedRun> | null;
export type IsolatedRunExecution = Promise<RunResult> | null;

export type IsolatedRunOptions = {
    readonly record: RunRecordSession | null;
    readonly baseline: RunResultSession | null;
    readonly source: IsolatedRunCollectionSource;
    readonly timing: RunTimingMeasurement | null;
};
type ResolveIsolatedRun = (
    command: RunCommand,
    dependencies: RunOrchestratorDependencies,
    input: ResolvedRunInput,
    options: IsolatedRunOptions
) => IsolatedRunResolution;
type RunInIsolation = (
    command: RunCommand,
    dependencies: RunOrchestratorDependencies,
    options: IsolatedRunOptions & { readonly signal: Readonly<AbortSignal> | null; },
    input: ResolvedRunInput
) => IsolatedRunExecution;

export type RunIsolation = {
    readonly resolve: ResolveIsolatedRun;
    readonly run: RunInIsolation;
};
export type RunInvocationRouting = {
    readonly isolation: RunIsolation;
    readonly source: IsolatedRunCollectionSource;
};
