import { inspect } from 'node:util';
import { workIdentityKey } from '../test-backbone/identity.ts';
import { formatFailureSummary } from '../reporters/failure-summary.ts';
import {
    commandLineExitCodes,
    type CommandLineRunnerResult,
    type HistoryCompareRequest
} from './command-line-command.ts';
import { limitHistoryPreview } from './history-preview.ts';
import { compareRuns } from './run-comparison.ts';
import type { RunComparison, RunVerdictTransition, UnfinishedRunWork } from './run-comparison-types.ts';

type Compared = Extract<RunComparison, { readonly kind: 'compared'; }>;
type Observation = RunVerdictTransition['before'];

function describeCondition(value: unknown): string {
    return value === null ? 'unknown' : inspect(value, {
        breakLength: Number.POSITIVE_INFINITY,
        colors: false,
        depth: 4,
        maxArrayLength: 4,
        maxStringLength: 256,
        sorted: true
    });
}

function describeWork(state: UnfinishedRunWork['after']): string {
    return state.kind === 'observed' ? state.observation.verdict : state.kind;
}

function* diagnostics(side: string, observation: Observation): Iterable<string> {
    if (observation.outcome?.kind === 'fail') {
        for (const failure of observation.outcome.failures) {
            yield `  ${side}: ${formatFailureSummary(failure)}`;
        }
    }
}

function* renderTransitions(label: string, transitions: readonly RunVerdictTransition[]): Iterable<string> {
    for (const { workId, before, after } of transitions) {
        yield `${label}: ${workIdentityKey(workId)} ${before.verdict} -> ${after.verdict}`;
        yield* diagnostics('before', before);
        yield* diagnostics('after', after);
    }
}

function* renderRun(side: string, run: Compared['before']): Iterable<string> {
    const reference = run.recordKind === 'merged' ? ', conditions include merged reference facts' : '';
    yield `${side} ${run.runId} (${run.recordKind}, ${run.status}${reference})`;
    for (const error of run.runnerErrors) {
        const work = error.attributedToWork;
        const scope = work === null || work === undefined ? '' : ` [${workIdentityKey(work)}]`;
        yield `  ${side} runner error${scope}: ${error.message}`;
    }
}

function* renderWork(comparison: Compared): Iterable<string> {
    const { newlyFailing, recovered, otherTransitions, oneSided, unfinished } = comparison;
    yield* renderTransitions('Newly failing', newlyFailing);
    yield* renderTransitions('Recovered', recovered);
    yield* renderTransitions('Other transition', otherTransitions);
    for (const { workId, side, observation } of oneSided) {
        yield `Only observed ${side}: ${workIdentityKey(workId)} ${observation.verdict}`;
        yield* diagnostics(side, observation);
    }
    for (const work of unfinished) {
        yield `Unfinished: ${workIdentityKey(work.workId)} ${describeWork(work.before)} -> ${describeWork(work.after)}`;
    }
}

function* renderComparison(comparison: Compared): Iterable<string> {
    const { before, after, newlyFailing, recovered, otherTransitions, oneSided, unfinished } = comparison;
    yield `Newly failing ${newlyFailing.length}, recovered ${recovered.length}, ` +
        `other transitions ${otherTransitions.length}, one-sided ${oneSided.length}, unfinished ${unfinished.length}`;
    yield* renderRun('Before', before);
    yield* renderRun('After', after);
    for (const entry of comparison.conditions) {
        yield `Condition ${entry.field}: ${describeCondition(entry.before)} -> ${describeCondition(entry.after)}`;
    }
    yield* renderWork(comparison);
}

export function reportRunComparison(comparison: RunComparison): CommandLineRunnerResult {
    if (comparison.kind === 'unavailable') {
        return {
            exitCode: commandLineExitCodes.runnerError,
            runResult: null,
            stdoutLines: [],
            fallbackDiagnostics: comparison.sides.map(function describeUnavailable({ side, runId, reason }) {
                return `Cannot compare ${side} run ${runId}: detailed result unavailable (${reason}).`;
            })
        };
    }
    return {
        exitCode: commandLineExitCodes.pass,
        runResult: null,
        stdoutLines: Array.from(limitHistoryPreview(renderComparison(comparison))),
        fallbackDiagnostics: []
    };
}

export async function compareHistoryRuns(
    runtimeStateDir: string,
    request: Pick<HistoryCompareRequest, 'afterId' | 'beforeId'>
): Promise<CommandLineRunnerResult> {
    const comparison = await compareRuns({ runtimeStateDir, beforeId: request.beforeId, afterId: request.afterId });
    return reportRunComparison(comparison);
}
