import { messageWithReasons } from '../compare/failure-reasons.ts';
import type { AttemptId, CaseId, WorkId } from './identity.ts';

type RunnerErrorSubtypeByName = {
    readonly witnessReplay: 'witness-replay';
    readonly artifact: 'artifact';
    readonly attributionDrift: 'attribution-drift';
    readonly coverage: 'coverage';
    readonly crash: 'crash';
    readonly fixture: 'fixture';
    readonly loader: 'loader';
    readonly measurement: 'measurement';
    readonly merge: 'merge';
    readonly permission: 'permission';
    readonly reporter: 'reporter';
    readonly processExhaustion: 'process-exhaustion';
    readonly runtimeState: 'runtime-state';
    readonly runtimePolicy: 'runtime-policy';
    readonly uncaughtException: 'uncaught-exception';
    readonly unhandledRejection: 'unhandled-rejection';
};

type RunnerErrorSubtype = RunnerErrorSubtypeByName[keyof RunnerErrorSubtypeByName];

type RunnerErrorDiagnostic = {
    readonly label: string;
    readonly value: string;
};

export type RunnerError = {
    readonly attributedToAttempt: AttemptId | null;
    readonly attributedTo: CaseId | null;
    readonly attributedToWork?: WorkId | null;
    readonly cause: unknown;
    readonly diagnostics: readonly RunnerErrorDiagnostic[];
    readonly message: string;
    readonly subtype: RunnerErrorSubtype;
};

const caseRunnerErrorBrand = Symbol.for('@overkill-dev/engine/CaseRunnerError');

export type CaseRunnerErrorOptions = {
    readonly cause: unknown;
    readonly subtype: RunnerErrorSubtype;
};

export class CaseRunnerError extends Error {
    private readonly runnerErrorCause: unknown;
    private readonly runnerErrorSubtype: RunnerErrorSubtype;

    public constructor(message: string, options: CaseRunnerErrorOptions) {
        super(message, options);
        this.name = 'CaseRunnerError';
        this.runnerErrorCause = options.cause;
        this.runnerErrorSubtype = options.subtype;

        Object.defineProperty(this, caseRunnerErrorBrand, {
            value: true
        });
    }

    public runnerError(attributedTo: CaseId, attributedToWork: WorkId): RunnerError {
        return {
            attributedToAttempt: null,
            attributedTo,
            attributedToWork,
            cause: this.runnerErrorCause,
            diagnostics: [],
            message: messageWithReasons(this.message, this.runnerErrorCause),
            subtype: this.runnerErrorSubtype
        };
    }
}

function hasCaseRunnerErrorBrand(value: unknown): boolean {
    if (typeof value !== 'object' || value === null) {
        return false;
    }

    return Reflect.get(value, caseRunnerErrorBrand) === true &&
        typeof Reflect.get(value, 'runnerError') === 'function';
}

export function isCaseRunnerError(value: unknown): value is CaseRunnerError {
    return value instanceof CaseRunnerError || hasCaseRunnerErrorBrand(value);
}
