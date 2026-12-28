import type { SerializedValue } from '../compare/serialized-value-shape.ts';
import type { ResourceCheckFailure } from '../resource-check-protocol.ts';
import type {
    FailedCheck,
    NonEmptyReadonlyArray,
    ResolvableSourceLocation
} from '../assertion-protocol/assertion-node-shape.ts';
import type { BenchmarkExecutionResult } from '../engine/benchmark-result.ts';
import type { RunArtifactId } from './run-artifact-id.ts';
import type { RunnerError } from './runner-error.ts';
import type { PropertyInvocationEvidence } from './property-failure-evidence.ts';
import type { TestContractFailureCode } from './test-contract-failure-code.ts';
import type { AttemptId, CaseId, WorkId } from './identity.ts';

export type PropertyCaseEvidence = {
    readonly invocations: readonly PropertyInvocationEvidence[];
};

export type TestAttemptResult = {
    readonly property: PropertyCaseEvidence | null;
    readonly benchmark: BenchmarkExecutionResult | null;
    readonly attempt: AttemptId;
    readonly outcome: TestOutcome | null;
    readonly verdict: TestVerdict;
    readonly durationMicroseconds: number;
};

export type RetrySummary = {
    readonly attempts: number;
    readonly finalVerdict: TestVerdict;
};

export type PerTestResult = {
    readonly property: PropertyCaseEvidence | null;
    readonly benchmark: BenchmarkExecutionResult | null;
    readonly attempts: NonEmptyReadonlyArray<TestAttemptResult>;
    readonly retried: RetrySummary | null;
    readonly definitionLocations: NonEmptyReadonlyArray<ResolvableSourceLocation>;
    readonly id: CaseId;
    readonly outcome: TestOutcome | null;
    readonly verdict: TestVerdict;
    readonly workId: WorkId;
    readonly durationMicroseconds: number;
};

export type PassOutcome = {
    readonly checks?: never;
    readonly kind: 'pass';
    readonly reason?: never;
};

export type AssertionTestFailure = {
    readonly checks: NonEmptyReadonlyArray<FailedCheck>;
    readonly kind: 'assertion';
};

type TestErrorDetails =
    {
        readonly message: string;
        readonly name: string;
        readonly stack: string | null;
    } &
    (
        { readonly thrown: SerializedValue; readonly thrownEncoding: 'serialized'; } |
        { readonly thrown: unknown; readonly thrownEncoding?: never; }
    );

export type BodyErrorTestFailure = {
    readonly error: TestErrorDetails;
    readonly kind: 'body-error';
};

export type TestContractFailure = {
    readonly actual: unknown;
    readonly code: TestContractFailureCode;
    readonly expected: string;
    readonly kind: 'test-contract';
    readonly summary: string;
};

type TimeoutTestFailure = {
    readonly deadlineMilliseconds: number;
    readonly elapsedMilliseconds: number;
    readonly kind: 'timeout';
};

type CleanupErrorTestFailure = {
    readonly error: TestErrorDetails;
    readonly kind: 'cleanup-error';
};

export type HedgedDuplicateConflictFailure = {
    readonly artifact: RunArtifactId;
    readonly kind: 'hedged-duplicate-conflict';
    readonly summary: string;
};

export type TestFailure = (readonly [
    AssertionTestFailure,
    BodyErrorTestFailure,
    CleanupErrorTestFailure,
    HedgedDuplicateConflictFailure,
    ResourceCheckFailure,
    TestContractFailure,
    TimeoutTestFailure
])[number];

export type FailOutcome = {
    readonly failures: NonEmptyReadonlyArray<TestFailure>;
    readonly kind: 'fail';
    readonly reason?: never;
};

export type SkipOutcome = {
    readonly checks?: never;
    readonly kind: 'skip';
    readonly reason: string;
};

export type InconclusiveOutcome = {
    readonly checks?: never;
    readonly kind: 'inconclusive';
    readonly reason: string;
};

export type TestOutcome = FailOutcome | InconclusiveOutcome | PassOutcome | SkipOutcome;
export type TestVerdict = TestOutcome['kind'] | 'crashed' | 'process-exhausted' | 'runtime-policy';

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

export function verdictFromOutcome(outcome: TestOutcome): TestVerdict {
    return outcome.kind;
}

export type ExecutedCase = {
    readonly result: PerTestResult;
    readonly runnerErrors: readonly RunnerError[];
    readonly durationMicroseconds: number;
};

export type OrphanedNode = {
    readonly definitionLocations: NonEmptyReadonlyArray<ResolvableSourceLocation>;
    readonly file: string | null;
    readonly kind: 'suite' | 'table' | 'test';
    readonly title: string;
};
