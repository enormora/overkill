import { types } from 'node:util';
import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import { readDiagnosticError } from '../compare/serialized-value.ts';
import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import type {
    NonEmptyReadonlyArray,
    ResolvableSourceLocation
} from '../assertion-protocol/assertion-node-shape.ts';
import type { BaselineRunReport } from './baseline-report.ts';
import type {
    TestDebugArtifact,
    AdapterArtifact,
    BoundaryFailureArtifact,
    CapturedOutputArtifact,
    FailureFollowUp,
    RunArtifactId
} from './run-artifact.ts';
import type { AttemptId, CaseId, WorkId } from './identity.ts';

import type { RunTimings } from './run-timings.ts';
import type { RunProcessUsage } from './process-usage.ts';
import type { CoverageArtifact, CoverageRunnerErrorCause } from './coverage-artifact.ts';
import type { RuntimeAttachmentArtifact } from './runtime-attachment.ts';

import type { PerTestResult, TestAttemptResult, TestOutcome, TestVerdict } from './test-result.ts';

/* eslint-disable no-barrel-files/no-barrel-files -- This result model preserves its public type surface. */
export type {
    PropertyCaseEvidence,
    TestAttemptResult,
    RetrySummary,
    PerTestResult,
    PassOutcome,
    AssertionTestFailure,
    BodyErrorTestFailure,
    TestContractFailure,
    HedgedDuplicateConflictFailure,
    TestFailure,
    FailOutcome,
    SkipOutcome,
    InconclusiveOutcome,
    TestOutcome,
    TestVerdict
} from './test-result.ts';
export type { BaselineReportSummary } from './baseline-report.ts';
export type { FailureFollowUp, FailureFollowUpAction, FailureRerun } from './run-artifact.ts';
/* eslint-enable no-barrel-files/no-barrel-files -- Result behavior follows. */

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

export type RunnerError = {
    readonly attributedToAttempt: AttemptId | null;
    readonly attributedTo: CaseId | null;
    readonly attributedToWork?: WorkId | null;
    readonly cause: unknown;
    readonly diagnostics: readonly RunnerErrorDiagnostic[];
    readonly message: string;
    readonly subtype: RunnerErrorSubtype;
};

export type CoverageRunnerError = RunnerError & {
    readonly cause: CoverageRunnerErrorCause;
    readonly subtype: 'coverage';
};

type RunnerErrorDiagnostic = {
    readonly label: string;
    readonly value: string;
};

type PermissionDeniedRunnerErrorBoundaryByName = {
    readonly inProcess: 'in-process';
    readonly none: null;
    readonly supervisedChild: 'supervised-child';
    readonly workerPoolHost: 'worker-pool-host';
    readonly workerPoolWorker: 'worker-pool-worker';
};

type PermissionDeniedRunnerErrorBoundary =
    PermissionDeniedRunnerErrorBoundaryByName[keyof PermissionDeniedRunnerErrorBoundaryByName];

export type PermissionDeniedRunnerErrorPhase = 'body' | 'collection' | 'load' | 'out-of-test' | 'run' | null;
type PermissionDeniedRunnerErrorHook = 'uncaughtException' | 'unhandledRejection' | null;
type PermissionDeniedRunnerErrorSource = 'diagnostic-channel' | 'throw';

type SerializedPermissionDeniedError = {
    readonly code: string | null;
    readonly message: string;
    readonly name: string;
    readonly permission: string | null;
    readonly resource: string | null;
    readonly stack: string | null;
};

export type PermissionDeniedRunnerErrorCause = {
    readonly boundary: PermissionDeniedRunnerErrorBoundary;
    readonly capability: string | null;
    readonly diagnosticChannel: string | null;
    readonly error: SerializedPermissionDeniedError | null;
    readonly hook: PermissionDeniedRunnerErrorHook;
    readonly kind: 'node-permission-denial';
    readonly permission: string | null;
    readonly phase: PermissionDeniedRunnerErrorPhase;
    readonly resource: string | null;
    readonly source: PermissionDeniedRunnerErrorSource;
};

export type PermissionDeniedRunnerError = RunnerError & {
    readonly cause: PermissionDeniedRunnerErrorCause;
    readonly subtype: 'permission';
};

export type PermissionDeniedRunnerErrorContext = {
    readonly attributedTo: CaseId | null;
    readonly attributedToWork: WorkId | null;
    readonly boundary: PermissionDeniedRunnerErrorBoundary;
    readonly diagnosticChannel: string | null;
    readonly hook: PermissionDeniedRunnerErrorHook;
    readonly phase: PermissionDeniedRunnerErrorPhase;
};

export type PermissionDeniedDiagnostic = {
    readonly channel: string;
    readonly fallbackCapability: string | null;
    readonly message: unknown;
};

type PermissionDeniedCauseInput = {
    readonly capabilityFallback: string | null;
    readonly context: PermissionDeniedRunnerErrorContext;
    readonly diagnosticMessage: unknown;
    readonly error: unknown;
    readonly source: PermissionDeniedRunnerErrorSource;
};

const permissionCapabilities: Readonly<Record<string, string>> = {
    ChildProcess: 'child-process',
    FileSystemRead: 'fs-read',
    FileSystemWrite: 'fs-write',
    Inspector: 'inspector',
    Network: 'net',
    OpenSSLStore: 'openssl-store',
    WASI: 'wasi',
    WorkerThreads: 'worker'
};

function readStringProperty(value: unknown, property: string): string | null {
    if (value === null || typeof value !== 'object' || types.isProxy(value)) {
        return null;
    }

    const propertyValue: unknown = Object.getOwnPropertyDescriptor(value, property)?.value;

    return typeof propertyValue === 'string' ? propertyValue : null;
}

function accessDeniedErrorCode(error: unknown): string | null {
    return readStringProperty(error, 'code');
}

function permissionCapability(permission: string | null, fallback: string | null): string | null {
    if (permission === null) {
        return fallback;
    }

    return permissionCapabilities[permission] ?? fallback;
}

function boundedPermissionField(value: string | null): string | null {
    return value === null ? null : boundDiagnosticText(value);
}

function serializedDeniedError(error: unknown): SerializedPermissionDeniedError {
    const details = readDiagnosticError(error);
    return {
        code: boundedPermissionField(accessDeniedErrorCode(error)),
        message: boundDiagnosticText(details?.message ?? (typeof error === 'string' ? error : 'Permission denied.')),
        name: boundDiagnosticText(details?.name ?? 'Error'),
        permission: boundedPermissionField(readStringProperty(error, 'permission')),
        resource: boundedPermissionField(readStringProperty(error, 'resource')),
        stack: details === null ? null : details.stack === null
            ? '[serialization omitted: stack-accessor]' : boundDiagnosticText(details.stack)
    };
}

function permissionDeniedMessage(permission: string | null, resource: string | null): string {
    const permissionLabel = permission ?? 'unknown permission';

    return resource === null
        ? `Permission denied: ${permissionLabel}.`
        : `Permission denied: ${permissionLabel} for ${resource}.`;
}

function permissionDeniedCause(input: PermissionDeniedCauseInput): PermissionDeniedRunnerErrorCause {
    const permission = readStringProperty(input.error, 'permission') ??
        readStringProperty(input.diagnosticMessage, 'permission');
    const resource = readStringProperty(input.error, 'resource') ??
        readStringProperty(input.diagnosticMessage, 'resource');

    return {
        boundary: input.context.boundary,
        capability: permissionCapability(permission, input.capabilityFallback),
        diagnosticChannel: input.context.diagnosticChannel,
        error: input.error === null ? null : serializedDeniedError(input.error),
        hook: input.context.hook,
        kind: 'node-permission-denial',
        permission,
        phase: input.context.phase,
        resource,
        source: input.source
    };
}

function permissionDeniedRunnerError(
    context: PermissionDeniedRunnerErrorContext,
    cause: PermissionDeniedRunnerErrorCause
): PermissionDeniedRunnerError {
    return {
        attributedToAttempt: null,
        attributedTo: context.attributedTo,
        attributedToWork: context.attributedToWork,
        cause,
        diagnostics: [],
        message: permissionDeniedMessage(cause.permission, cause.resource),
        subtype: 'permission'
    };
}

export function isAccessDeniedError(error: unknown): boolean {
    return accessDeniedErrorCode(error) === 'ERR_ACCESS_DENIED';
}

export function permissionDeniedRunnerErrorFromThrown(
    error: unknown,
    context: PermissionDeniedRunnerErrorContext
): PermissionDeniedRunnerError | null {
    if (!isAccessDeniedError(error)) {
        return null;
    }

    return permissionDeniedRunnerError(
        context,
        permissionDeniedCause({
            capabilityFallback: null,
            context,
            diagnosticMessage: null,
            error,
            source: 'throw'
        })
    );
}

export function permissionDeniedRunnerErrorFromDiagnostic(
    diagnostic: PermissionDeniedDiagnostic,
    context: PermissionDeniedRunnerErrorContext
): PermissionDeniedRunnerError {
    return permissionDeniedRunnerError(
        context,
        permissionDeniedCause({
            capabilityFallback: diagnostic.fallbackCapability,
            context: {
                ...context,
                diagnosticChannel: diagnostic.channel
            },
            diagnosticMessage: diagnostic.message,
            error: null,
            source: 'diagnostic-channel'
        })
    );
}

export function isPermissionDeniedRunnerError(error: RunnerError): error is PermissionDeniedRunnerError {
    return error.subtype === 'permission' &&
        typeof error.cause === 'object' &&
        error.cause !== null &&
        Reflect.get(error.cause, 'kind') === 'node-permission-denial';
}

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
            message: this.message,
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

export type RunSummary = {
    readonly crashed: number;
    readonly defined: number;
    readonly discovered: number;
    readonly failed: number;
    readonly inconclusive: number;
    readonly passed: number;
    readonly planned: number;
    readonly processExhausted: number;
    readonly runtimePolicy: number;
    readonly skipped: number;
};

export type RunStatus = 'failed' | 'passed';
export type RunPlanStatus = 'empty-selection' | 'empty-shard' | 'planned';

function failingRunConditions(summary: RunSummary, runnerErrors: readonly RunnerError[]): readonly boolean[] {
    return [
        runnerErrors.length > 0,
        summary.crashed > 0,
        summary.failed > 0,
        summary.planned === 0,
        summary.processExhausted > 0,
        summary.runtimePolicy > 0
    ];
}

export function runStatusFromSummary(
    summary: RunSummary,
    runnerErrors: readonly RunnerError[]
): RunStatus {
    return failingRunConditions(summary, runnerErrors).includes(true) ? 'failed' : 'passed';
}

export function runStatusFromPlan(
    summary: RunSummary,
    runnerErrors: readonly RunnerError[],
    planStatus: RunPlanStatus
): RunStatus {
    const hasNoRunnerErrors = runnerErrors.length === 0;
    return hasNoRunnerErrors && planStatus === 'empty-shard'
        ? 'passed'
        : runStatusFromSummary(summary, runnerErrors);
}

type SingleResultKeys = Exclude<keyof PerTestResult, 'attempts' | 'benchmark' | 'property' | 'retried'>;
type SingleTestResult = Pick<PerTestResult, SingleResultKeys>;
type SingleBenchmarkResult = Pick<PerTestResult, 'benchmark'> & SingleTestResult;
type SinglePropertyResult = Pick<PerTestResult, 'property'> & (SingleBenchmarkResult | SingleTestResult);
type SingleAttemptInput = SingleBenchmarkResult | SinglePropertyResult | SingleTestResult;

function hasResultEvidence<Key extends 'benchmark' | 'property'>(
    result: SingleAttemptInput,
    key: Key
): result is Pick<PerTestResult, Key> & SingleAttemptInput {
    return Object.hasOwn(result, key);
}

export function singleAttemptResult(result: SingleAttemptInput, attempt: AttemptId): PerTestResult {
    const benchmark = hasResultEvidence(result, 'benchmark') ? result.benchmark : null;
    const property: PerTestResult['property'] = hasResultEvidence(result, 'property') ? result.property : null;
    return {
        ...result,
        property,
        benchmark,
        attempts: [ {
            property,
            benchmark,
            attempt,
            durationMicroseconds: result.durationMicroseconds,
            outcome: result.outcome,
            verdict: result.verdict
        } ],
        retried: null
    };
}

export type HedgedConflictEvidence = {
    readonly attachments: readonly RuntimeAttachmentArtifact[];
    readonly attempts: NonEmptyReadonlyArray<TestAttemptResult>;
    readonly outcome: TestOutcome | null;
    readonly verdict: TestVerdict;
};

export type HedgedConflictArtifactPayload = {
    readonly authoritative: HedgedConflictEvidence;
    readonly conflicting: HedgedConflictEvidence;
    readonly kind: 'hedged-conflict';
    readonly work: WorkId;
};

export type HedgedConflictArtifact = {
    readonly id: RunArtifactId & { readonly subtype: 'hedged-conflict'; };
    readonly payload: HedgedConflictArtifactPayload;
    readonly source: 'native';
};

type BoundaryDiagnosticArtifact = BoundaryFailureArtifact | CapturedOutputArtifact;
type DiagnosticArtifact = BoundaryDiagnosticArtifact | RuntimeAttachmentArtifact | TestDebugArtifact;
export type RunArtifact = AdapterArtifact | CoverageArtifact | DiagnosticArtifact | HedgedConflictArtifact;

export function isTestDebugArtifact(artifact: RunArtifact): artifact is TestDebugArtifact {
    return artifact.id.subtype === 'debug' && artifact.payload.kind === 'debug';
}

export type SuiteRunCounts = {
    readonly discovered: number;
    readonly executed: number;
    readonly planned: number;
};

export type OrphanedNode = {
    readonly definitionLocations: NonEmptyReadonlyArray<ResolvableSourceLocation>;
    readonly file: string | null;
    readonly kind: 'suite' | 'table' | 'test';
    readonly title: string;
};

export type RunResult = {
    readonly preparationFacts: Readonly<Record<string, unknown>> | null;
    readonly baselineReports: readonly BaselineRunReport[];
    readonly resourceChecks: readonly ResourceCheckSnapshot[];
    readonly artifacts: readonly RunArtifact[];
    readonly bySuite: Readonly<Record<string, SuiteRunCounts>>;
    readonly orphans: readonly OrphanedNode[];
    readonly perTest: readonly PerTestResult[];
    readonly planStatus: RunPlanStatus;
    readonly processUsage: RunProcessUsage | null;
    readonly runnerErrors: readonly RunnerError[];
    readonly status: RunStatus;
    readonly summary: RunSummary;
    readonly timings: RunTimings;
};

export function verdictFromOutcome(outcome: TestOutcome): TestVerdict {
    return outcome.kind;
}

export type ExecutedCase = {
    readonly result: PerTestResult;
    readonly runnerErrors: readonly RunnerError[];
    readonly durationMicroseconds: number;
};

export type RunCompletionState = 'completed' | 'interrupted' | 'not-started' | 'started' | 'unknown';
type StopState = Extract<RunCompletionState, 'interrupted' | 'not-started'>;

export const profileArtifactStorageLimitReason = 'Profile exceeded the remaining artifact storage limit.';

const completionDiagnostic = 'Execution completion';

export function markRunStop(error: RunnerError, state: StopState): RunnerError {
    return { ...error, diagnostics: [ ...error.diagnostics, { label: completionDiagnostic, value: state } ] };
}

export function describeRunCompletion(
    errors: readonly RunnerError[],
    fallback: RunCompletionState
): RunCompletionState {
    const marks = new Set(errors.flatMap(function completionMarks(error) {
        return error
            .diagnostics
            .filter(function describesCompletion(item) {
                return item.label === completionDiagnostic;
            })
            .map(function completion(item) {
                return item.value;
            });
    }));
    if (fallback === 'interrupted' || marks.has('interrupted')) {
        return 'interrupted';
    }
    return marks.has('not-started') ? 'not-started' : fallback;
}

export type RunReport = {
    readonly failureFollowUp?: readonly FailureFollowUp[];
    readonly context: {
        readonly id: string | null;
        readonly startedAt: string | null;
        readonly execution?: RunCompletionState;
        readonly facts: RunResult['preparationFacts'];
    };
    readonly result: RunResult;
};
