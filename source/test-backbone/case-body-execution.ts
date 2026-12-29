import { createThrownErrorRecord, type ThrownErrorRecord } from '../assertion-protocol/thrown-error-record.ts';
import { isPropertyInconclusiveSignalError, isPropertyTermination } from './property-control-error.ts';
import { isRequireFailedSignalError, isTestContractSignalError } from './assertion-control-error.ts';
import { isTestContractFailure, type AssertionRecorder } from './assertion-recorder.ts';
import { isNodeAssertionError, nodeAssertionErrorFailure } from './node-assertion-error.ts';
import { isCaseRunnerError, type RunnerError } from './runner-error.ts';
import type { TestContractFailure } from './test-result.ts';
import { permissionDeniedRunnerErrorFromThrown } from './permission-denied-runner-error.ts';
import { bodyImplementationLoadError, type ExecutedBody } from './body-result.ts';
import type { TestPlanCase } from './test-plan.ts';

type FinishedCaseCleanup = {
    readonly cleanupErrors: readonly ThrownErrorRecord[];
    readonly runnerErrors: readonly RunnerError[];
};
function caseRunnerError(testCase: TestPlanCase, error: unknown): RunnerError | null {
    const loadError = bodyImplementationLoadError(error, testCase.id, testCase.workId);
    if (loadError !== null) {
        return loadError;
    }
    if (isCaseRunnerError(error)) {
        return error.runnerError(testCase.id, testCase.workId);
    }

    return permissionDeniedRunnerErrorFromThrown(error, {
        attributedTo: testCase.id,
        attributedToWork: testCase.workId,
        boundary: null,
        diagnosticChannel: null,
        hook: null,
        phase: 'body'
    });
}

function finishedCaseCleanup(testCase: TestPlanCase, cleanupErrors: readonly unknown[]): FinishedCaseCleanup {
    const bodyErrors: ThrownErrorRecord[] = [];
    const runnerErrors: RunnerError[] = [];

    for (const error of cleanupErrors) {
        const runnerError = caseRunnerError(testCase, error);

        if (runnerError === null) {
            bodyErrors.push(createThrownErrorRecord(error));
        } else {
            runnerErrors.push(runnerError);
        }
    }

    return {
        cleanupErrors: bodyErrors,
        runnerErrors
    };
}

type BodyErrorRecord = ThrownErrorRecord;

type FailedBodyInput = {
    readonly context: BodyResultContext;
    readonly error: unknown;
    readonly testCase: TestPlanCase;
};

type CompletedBodyInput = {
    readonly assertionResult: unknown;
    readonly context: BodyResultContext;
};

export type BodyResultContext = {
    readonly cleanupErrors: readonly BodyErrorRecord[];
    readonly contractFailures: readonly TestContractFailure[];
    readonly recorder: AssertionRecorder;
    readonly runnerErrors: readonly RunnerError[];
};

type FinishedScope = {
    readonly cleanupErrors: readonly unknown[];
    readonly lifecycleFailures: readonly TestContractFailure[];
};

export function interruptedBody(context: BodyResultContext): ExecutedBody {
    return {
        bodyError: null,
        inconclusiveReason: null,
        cleanupErrors: context.cleanupErrors,
        contractFailures: context.contractFailures,
        requireFailed: context.recorder.requireFailed(),
        runnerErrors: context.runnerErrors,
        returnedAssertions: context.recorder.activeRecordedAssertions()
    };
}

function requireFailedBody(context: BodyResultContext): ExecutedBody {
    const { cleanupErrors, contractFailures, recorder, runnerErrors } = context;

    return {
        bodyError: null,
        inconclusiveReason: null,
        cleanupErrors,
        contractFailures,
        requireFailed: true,
        runnerErrors,
        returnedAssertions: recorder.activeRecordedAssertions()
    };
}

function contractFailedBody(
    context: BodyResultContext,
    contractFailures: readonly TestContractFailure[]
): ExecutedBody {
    const { cleanupErrors, recorder, runnerErrors } = context;

    return {
        bodyError: null,
        inconclusiveReason: null,
        cleanupErrors,
        contractFailures,
        requireFailed: false,
        runnerErrors,
        returnedAssertions: recorder.activeRecordedAssertions()
    };
}

export function bodyErrorResult(context: BodyResultContext, error: unknown): ExecutedBody {
    const { cleanupErrors, contractFailures, recorder, runnerErrors } = context;

    return {
        bodyError: createThrownErrorRecord(error),
        inconclusiveReason: null,
        cleanupErrors,
        contractFailures,
        requireFailed: false,
        runnerErrors,
        returnedAssertions: recorder.activeRecordedAssertions()
    };
}

function caseRunnerErrorBody(
    context: BodyResultContext,
    runnerError: RunnerError
): ExecutedBody {
    const { cleanupErrors, contractFailures, recorder, runnerErrors } = context;

    return {
        bodyError: null,
        inconclusiveReason: null,
        cleanupErrors,
        contractFailures,
        requireFailed: false,
        runnerErrors: [ runnerError, ...runnerErrors ],
        returnedAssertions: recorder.activeRecordedAssertions()
    };
}

function nodeAssertionFailedBody(
    testCase: TestPlanCase,
    context: BodyResultContext,
    error: unknown
): ExecutedBody {
    return {
        bodyError: null,
        inconclusiveReason: null,
        cleanupErrors: context.cleanupErrors,
        contractFailures: context.contractFailures,
        requireFailed: false,
        runnerErrors: context.runnerErrors,
        returnedAssertions: [
            ...context.recorder.activeRecordedAssertions(),
            nodeAssertionErrorFailure(error, testCase.definitionLocations[0])
        ]
    };
}

export function completedBody(input: CompletedBodyInput): ExecutedBody {
    const { assertionResult, context } = input;
    const { recorder } = context;

    if (recorder.requireFailed()) {
        return requireFailedBody(context);
    }

    if (recorder.hasContractFailures()) {
        return contractFailedBody(context, context.contractFailures);
    }

    const returnedAssertions = recorder.returnedAssertions(assertionResult);

    if (isTestContractFailure(returnedAssertions)) {
        return contractFailedBody(context, [ returnedAssertions, ...context.contractFailures ]);
    }

    return {
        bodyError: null,
        inconclusiveReason: null,
        cleanupErrors: context.cleanupErrors,
        contractFailures: context.contractFailures,
        requireFailed: false,
        runnerErrors: context.runnerErrors,
        returnedAssertions
    };
}

export function completedThrowingBody(context: BodyResultContext): ExecutedBody {
    const { recorder } = context;
    if (recorder.requireFailed()) {
        return requireFailedBody(context);
    }

    if (recorder.hasContractFailures()) {
        return contractFailedBody(context, context.contractFailures);
    }

    const returnedAssertions = recorder.completedThrowingAssertions();

    return isTestContractFailure(returnedAssertions)
        ? contractFailedBody(context, [ returnedAssertions, ...context.contractFailures ])
        : {
            bodyError: null,
            inconclusiveReason: null,
            cleanupErrors: context.cleanupErrors,
            contractFailures: context.contractFailures,
            requireFailed: false,
            runnerErrors: context.runnerErrors,
            returnedAssertions
        };
}

function failedContractSignal(context: BodyResultContext, error: unknown, failure: TestContractFailure): ExecutedBody {
    if (failure.code === 'late-assertion-activity' && !context.contractFailures.includes(failure)) {
        return bodyErrorResult(context, error);
    }
    return contractFailedBody(context, Array.from(new Set([ ...context.contractFailures, failure ])));
}

function nonRunnerFailedBody(input: FailedBodyInput): ExecutedBody {
    const { context, error } = input;

    if (isRequireFailedSignalError(error)) {
        return requireFailedBody(context);
    }

    if (isTestContractSignalError(error)) {
        return failedContractSignal(context, error, error.failure());
    }

    if (
        input.testCase.execution.kind === 'body' &&
        input.testCase.execution.bodyMode === 'throwing' &&
        isNodeAssertionError(error)
    ) {
        return nodeAssertionFailedBody(input.testCase, context, error);
    }

    return bodyErrorResult(context, error);
}

export function failedBody(input: FailedBodyInput): ExecutedBody {
    const { context, error, testCase } = input;
    if (isPropertyInconclusiveSignalError(error)) {
        return {
            bodyError: null,
            inconclusiveReason: error.message,
            cleanupErrors: context.cleanupErrors,
            contractFailures: context.contractFailures,
            runnerErrors: context.runnerErrors,
            requireFailed: context.recorder.requireFailed(),
            returnedAssertions: context.recorder.activeRecordedAssertions()
        };
    }
    if (isPropertyTermination(error)) {
        return {
            ...error.result,
            cleanupErrors: [ ...error.result.cleanupErrors, ...context.cleanupErrors ],
            contractFailures: Array.from(new Set([ ...context.contractFailures, ...error.result.contractFailures ])),
            runnerErrors: [ ...error.result.runnerErrors, ...context.runnerErrors ]
        };
    }
    const runnerError = caseRunnerError(testCase, error);

    if (runnerError !== null) {
        return caseRunnerErrorBody(context, runnerError);
    }

    return nonRunnerFailedBody(input);
}

export function bodyResultContext(
    recorder: AssertionRecorder,
    testCase: TestPlanCase,
    finishedScope: FinishedScope,
    sampleCleanupErrors: readonly unknown[]
): BodyResultContext {
    const recorded = recorder.contractFailures();
    const errors = [ ...sampleCleanupErrors, ...finishedScope.cleanupErrors ];
    const cleanupErrors = errors.filter(function independentError(error) {
        return recorded.length === 0 || !isTestContractSignalError(error) || !recorded.includes(error.failure());
    });
    const cleanup = finishedCaseCleanup(testCase, cleanupErrors);

    return {
        cleanupErrors: cleanup.cleanupErrors,
        contractFailures: [ ...recorded, ...finishedScope.lifecycleFailures ],
        recorder,
        runnerErrors: cleanup.runnerErrors
    };
}
