import { replayEmptySelection } from './replay-empty-selection.ts';
import type { PreparedRun, RunPreparationInput } from './prepared-run-types.ts';
import type {
    ResolvedRunInput,
    RunExecutionInvocation,
    RunInvocation,
    RunPolicyObserver
} from './run-input-resolution.ts';
import type { IsolatedRunOptions, RunIsolation } from './run-isolation-types.ts';
import { prepareRun } from './run-preparation.ts';
import { withDiagnosticVolumeMemory } from './run-evidence-memory.ts';
import { runLocalCommand } from './run-local-command.ts';
import { prepareSupervisedChild } from './prepared-supervised-child.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';

type RunResult = Awaited<ReturnType<RunOrchestratorDependencies['execute']>>;

export async function withPreparedRunInput<Result>(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    source: IsolatedRunOptions['source'],
    operation: (
        observePolicy: RunPolicyObserver | null,
        executionDependencies: RunOrchestratorDependencies
    ) => Promise<Result>
): Promise<Result> {
    const preparation = prepareSupervisedChild(invocation, dependencies, source);
    if (preparation === null) {
        return await operation(null, dependencies);
    }
    try {
        return await operation(preparation.observePolicy, { ...dependencies, startSupervisedChild: preparation.start });
    } finally {
        await preparation.close();
    }
}

type PreparedExecution = {
    readonly record: IsolatedRunOptions['record'];
    readonly source: IsolatedRunOptions['source'];
    readonly timing: NonNullable<IsolatedRunOptions['timing']>;
    readonly command: RunPreparationInput['command'];
    readonly dependencies: RunOrchestratorDependencies;
    readonly signal: Readonly<AbortSignal> | null;
    readonly isolation: RunIsolation;
};

async function executePreparedRun(prepared: PreparedRun, options: PreparedExecution): Promise<RunResult> {
    const { command: resolvedCommand, dependencies, source, timing } = options;
    const { input, session: baseline } = prepared;
    const executionDependencies = baseline === null ? dependencies : {
        ...dependencies,
        reporterDispatcher: baseline.reporterDispatcher,
        execute: dependencies.createExecution(baseline.reporterDispatcher)
    };
    const emptyReplay = replayEmptySelection({ ...options, input });
    if (emptyReplay !== null) {
        return await emptyReplay;
    }
    const isolatedResult = options.isolation.run(resolvedCommand, executionDependencies, {
        baseline,
        record: options.record,
        source,
        timing,
        signal: options.signal
    }, input);

    if (isolatedResult !== null) {
        return await isolatedResult;
    }

    return await runLocalCommand(resolvedCommand, executionDependencies, {
        baseline,
        input,
        source,
        timing,
        record: options.record
    }, options.signal);
}

function isRunResult(value: PreparedRun | RunResult): value is RunResult {
    return Object.hasOwn(value, 'summary');
}

type PreparedInvocation = PreparedExecution & { readonly input: ResolvedRunInput; };

async function executeInvocation(
    invocation: RunInvocation,
    options: PreparedInvocation
): Promise<RunResult> {
    const prepared = await prepareRun(invocation, options);
    if (isRunResult(prepared)) {
        return prepared;
    }
    const { profile } = prepared.input;
    if (profile.testFamily !== 'integration' || !profile.baselines.snapshots) {
        return await executePreparedRun(prepared, options);
    }
    const { withSnapshotRun } = await import('./snapshot-preparation.ts');
    return await withSnapshotRun(prepared.input, async function executeSnapshots() {
        return await executePreparedRun(prepared, options);
    });
}

export async function executePreparedInvocation(
    invocation: RunInvocation,
    options: PreparedInvocation
): Promise<RunResult> {
    return await withDiagnosticVolumeMemory(options.input.request.diagnosticVolume, async function executeRun() {
        return await executeInvocation(invocation, options);
    });
}
