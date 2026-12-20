import { appendRunnerErrors } from '../engine/execution-result.ts';
import { recordUndeliveredRunnerError } from '../engine/reporter-error-delivery-tracking.ts';
import type { RunResult, RunnerError } from '../engine/run-result.ts';
import { createResultFromResolutionError } from './run-collection-error-result.ts';
import { RunCollectionError } from './run-errors.ts';

export type RunRecordPhase = 'checkpoint' | 'complete' | 'facts' | 'interrupt' | 'start';

export class RunRecordError extends RunCollectionError {
    private readonly recordPath: string;
    private readonly recordPhase: RunRecordPhase;

    public constructor(filePath: string, options: Readonly<ErrorOptions>, phase: RunRecordPhase) {
        super(`Failed to persist run record during ${phase}: ${filePath}.`, options, 'runtime-state');
        this.name = 'RunRecordError';
        this.recordPath = filePath;
        this.recordPhase = phase;
    }

    public override runnerError(): RunnerError {
        return {
            ...super.runnerError(),
            diagnostics: [
                { label: 'Run record phase', value: this.recordPhase },
                { label: 'Run record path', value: this.recordPath }
            ]
        };
    }
}

export function runRecordPersistenceError(filePath: string, phase: RunRecordPhase, error: unknown): RunRecordError {
    return new RunRecordError(filePath, {
        cause: { error, kind: 'run-record-persistence', path: filePath, phase }
    }, phase);
}

export function interruptedRunResult(error: unknown): RunResult {
    return createResultFromResolutionError(
        new RunCollectionError('Run interrupted before completion.', {
            cause: error
        }, 'crash'),
        null
    );
}

export function resultWithPersistenceError(result: RunResult, error: RunRecordError, phase: RunRecordPhase): RunResult {
    const runnerError = error.runnerError();
    if (phase === 'complete') {
        recordUndeliveredRunnerError(runnerError);
    }
    return appendRunnerErrors(result, [ runnerError ]);
}

export async function completeRecordedRun(
    persistence: Promise<RunResult>,
    release: () => Promise<void>,
    filePath: string
): Promise<RunResult> {
    const failures: RunRecordError[] = [];
    async function persistAndRelease(): Promise<RunResult> {
        try {
            return await persistence;
        } finally {
            try {
                await release();
            } catch (error: unknown) {
                failures.push(runRecordPersistenceError(filePath, 'complete', error));
            }
        }
    }
    const result = await persistAndRelease();
    const [ failure ] = failures;
    return failure === undefined ? result : resultWithPersistenceError(result, failure, 'complete');
}
