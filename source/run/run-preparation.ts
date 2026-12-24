import type { RunResult } from './run-engine-primitives.ts';
import type { PreparedRun, RunPreparationInput } from './prepared-run-types.ts';
import type { ResolvedRunInput, RunInvocation } from './run-input-resolution.ts';

function needsOrdinaryBaselines(input: ResolvedRunInput): boolean {
    const { profile, request } = input;
    if (typeof profile.testFamily !== 'string' || profile.testFamily === 'benchmark') {
        return false;
    }
    return profile.baselines.snapshots || profile.baselines.adapters.length > 0 ||
        request.baselineUpdateMode !== 'none';
}

export async function prepareRun(
    invocation: RunInvocation,
    options: RunPreparationInput
): Promise<PreparedRun | RunResult> {
    if ([ 'test', 'baseline' ].includes(invocation.namespace)) {
        const { profile } = options.input;
        if (typeof profile.testFamily !== 'string' || !needsOrdinaryBaselines(options.input)) {
            return { input: options.input, session: null };
        }
        const { prepareOrdinaryBaselineRun } = await import('./baseline-preparation.ts');
        return await prepareOrdinaryBaselineRun(options);
    }
    const { prepareBenchmarkExecution } = await import('./benchmark-baseline-run.ts');
    return await prepareBenchmarkExecution(options);
}
