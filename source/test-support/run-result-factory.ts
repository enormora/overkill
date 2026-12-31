import { createDefaultWorkId, type CaseId, type WorkId } from '../test-backbone/identity.ts';
import type {
    FailedCheck,
    FailedLeafCheck,
    KnownSourceLocation,
    NonEmptyReadonlyArray,
    SourceLocation
} from '../assertion-protocol/assertion-node-shape.ts';
import type { DiffPathSegment } from '../diff/diff-shape.ts';
import { serializeValue } from '../compare/serialized-value.ts';
import {
    runStatusFromPlan,
    singleAttemptResult,
    type OrphanedNode,
    type RunnerError,
    type RunResult,
    type RunSummary,
    type SuiteRunCounts,
    type TestFailure,
    type TestOutcome,
    type TestVerdict
} from '../engine/run-result.ts';
import type { RunProcessUsage } from '../engine/process-usage.ts';
import { summaryRunTimings, type RunTimings } from '../engine/run-timings.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';

installNodePlatform();

type FailedCheckOverrides = {
    readonly actual?: unknown;
    readonly expected?: unknown;
    readonly id?: string;
    readonly kind?: 'leaf';
    readonly path?: readonly DiffPathSegment[];
    readonly source?: 'assert' | 'require';
    readonly sourceLocations?: NonEmptyReadonlyArray<Partial<KnownSourceLocation> | SourceLocation>;
    readonly summary?: string;
};

type AssertionTestFailureOverrides = {
    readonly checks?: readonly FailedCheckOverrides[];
    readonly kind?: 'assertion';
};

type BodyErrorTestFailureOverrides = {
    readonly error?: Extract<TestFailure, { readonly kind: 'body-error'; }>['error'];
    readonly kind: 'body-error';
};

type TestContractFailureOverrides = {
    readonly actual?: unknown;
    readonly code?: Extract<TestFailure, { readonly kind: 'test-contract'; }>['code'];
    readonly expected?: string;
    readonly kind: 'test-contract';
    readonly summary?: string;
};

type TestFailureOverrideByKind = {
    readonly assertion: AssertionTestFailureOverrides;
    readonly bodyError: BodyErrorTestFailureOverrides;
    readonly testContract: TestContractFailureOverrides;
};

type TestFailureOverrides = TestFailureOverrideByKind[keyof TestFailureOverrideByKind];

type FailOutcomeOverrides = {
    readonly checks?: readonly FailedCheckOverrides[];
    readonly failures?: readonly TestFailureOverrides[];
    readonly kind: 'fail';
};

type InconclusiveOutcomeOverrides = {
    readonly kind: 'inconclusive';
    readonly reason?: string;
};

type PassOutcomeOverrides = {
    readonly kind?: 'pass';
};

type SkipOutcomeOverrides = {
    readonly kind: 'skip';
    readonly reason?: string;
};

type TestOutcomeOverrideByKind = {
    readonly fail: FailOutcomeOverrides;
    readonly inconclusive: InconclusiveOutcomeOverrides;
    readonly pass: PassOutcomeOverrides;
    readonly skip: SkipOutcomeOverrides;
};

type TestOutcomeOverrides = TestOutcomeOverrideByKind[keyof TestOutcomeOverrideByKind];

type PerTestResultOverrides = {
    readonly definitionLocations?: RunResult['perTest'][number]['definitionLocations'];
    readonly id?: CaseId;
    readonly outcome?: TestOutcomeOverrides | null;
    readonly verdict?: TestVerdict;
    readonly workId?: WorkId;
    readonly durationMicroseconds?: number;
};

type OrphanedNodeOverrides = Partial<OrphanedNode>;

type RunnerErrorOverrides = Partial<RunnerError>;

export type RunResultOverrides = {
    readonly artifacts?: RunResult['artifacts'];
    readonly bySuite?: Readonly<Record<string, SuiteRunCounts>>;
    readonly leakDiagnostics?: RunResult['leakDiagnostics'];
    readonly orphans?: readonly OrphanedNodeOverrides[];
    readonly perTest?: readonly PerTestResultOverrides[];
    readonly planStatus?: RunResult['planStatus'];
    readonly processUsage?: RunProcessUsage | null;
    readonly runnerErrors?: readonly RunnerErrorOverrides[];
    readonly status?: RunResult['status'];
    readonly summary?: Partial<RunSummary>;
    readonly timings?: RunTimings;
    readonly totalWallTimeMicroseconds?: number;
};

type RunResultDefaultValues = Pick<
    RunResult,
    'artifacts' | 'bySuite' | 'leakDiagnostics' | 'planStatus' | 'processUsage' | 'timings'
>;

const defaultLocation: KnownSourceLocation = {
    column: null,
    file: 'source/example.test.ts',
    kind: 'known' as const,
    line: null
};

const defaultSummary: RunSummary = {
    crashed: 0,
    defined: 0,
    discovered: 0,
    failed: 0,
    inconclusive: 0,
    passed: 0,
    planned: 0,
    processExhausted: 0,
    runtimePolicy: 0,
    skipped: 0
};

const defaultRunResultValues: RunResultDefaultValues = {
    artifacts: [],
    bySuite: {},
    leakDiagnostics: { activeResources: { kind: 'observed' }, promises: { kind: 'observed' } },
    planStatus: 'planned',
    processUsage: null,
    timings: summaryRunTimings({
        testExecutionWallTimeMicroseconds: 0,
        totalWallTimeMicroseconds: 0
    })
};

const defaultCaseId: CaseId = {
    file: null,
    title: 'passes',
    params: null,
    suite: [ 'root' ]
};

const defaultFailedCheck: FailedLeafCheck = {
    actual: serializeValue(null),
    diff: null,
    expected: serializeValue(null),
    id: 'check',
    kind: 'leaf',
    path: [],
    source: 'assert',
    sourceLocations: [ defaultLocation ],
    summary: 'Check failed'
};

const defaultTestFailure: TestFailure = {
    checks: [ defaultFailedCheck ],
    kind: 'assertion'
};

const emptyOrphanedNodeOverrides: readonly OrphanedNodeOverrides[] = [];
const emptyPerTestResultOverrides: readonly PerTestResultOverrides[] = [];
const emptyRunnerErrorOverrides: readonly RunnerErrorOverrides[] = [];

function buildSourceLocation(location: Partial<KnownSourceLocation> | SourceLocation): SourceLocation {
    if (location.kind === 'unknown') {
        return location;
    }

    return { ...defaultLocation, ...location, kind: 'known' };
}

function buildSourceLocations(
    locations: NonEmptyReadonlyArray<Partial<KnownSourceLocation> | SourceLocation> | undefined
): NonEmptyReadonlyArray<SourceLocation> {
    if (locations === undefined) {
        return defaultFailedCheck.sourceLocations;
    }

    const [ firstLocation, ...remainingLocations ] = locations;

    return [
        buildSourceLocation(firstLocation),
        ...remainingLocations.map(buildSourceLocation)
    ];
}

function buildFailedCheck(overrides: FailedCheckOverrides = {}): FailedLeafCheck {
    const { actual, expected, sourceLocations, ...checkOverrides } = overrides;
    const hasActual = Object.hasOwn(overrides, 'actual');
    const hasExpected = Object.hasOwn(overrides, 'expected');

    return {
        ...defaultFailedCheck,
        ...checkOverrides,
        actual: hasActual ? serializeValue(actual) : defaultFailedCheck.actual,
        expected: hasExpected ? serializeValue(expected) : defaultFailedCheck.expected,
        sourceLocations: buildSourceLocations(sourceLocations)
    };
}

function buildFailedChecks(overrides: readonly FailedCheckOverrides[] | undefined): NonEmptyReadonlyArray<FailedCheck> {
    const checks = (overrides ?? [ {} ]).map(buildFailedCheck);

    if (checks.length === 0) {
        return [ defaultFailedCheck ];
    }

    const first = checks[0];

    if (first === undefined) {
        return [ defaultFailedCheck ];
    }

    return [ first, ...checks.slice(1) ];
}

function buildAssertionTestFailure(overrides: AssertionTestFailureOverrides): TestFailure {
    return {
        checks: buildFailedChecks(overrides.checks),
        kind: 'assertion'
    };
}

function buildBodyErrorTestFailure(overrides: BodyErrorTestFailureOverrides): TestFailure {
    return {
        error: overrides.error ?? {
            message: 'Body error',
            name: 'Error',
            stack: null,
            thrown: new Error('Body error')
        },
        kind: 'body-error'
    };
}

function buildTestContractFailure(overrides: TestContractFailureOverrides): TestFailure {
    return {
        actual: overrides.actual ?? 0,
        code: overrides.code ?? 'no-assertions',
        expected: overrides.expected ?? 'at least one assertion',
        kind: 'test-contract',
        summary: overrides.summary ?? 'Expected at least one assertion.'
    };
}

function buildTestFailure(overrides: TestFailureOverrides = {}): TestFailure {
    if (overrides.kind === 'body-error') {
        return buildBodyErrorTestFailure(overrides);
    }

    if (overrides.kind === 'test-contract') {
        return buildTestContractFailure(overrides);
    }

    return buildAssertionTestFailure(overrides);
}

function buildTestFailures(overrides: readonly TestFailureOverrides[]): NonEmptyReadonlyArray<TestFailure> {
    const failures = overrides.map(buildTestFailure);

    if (failures.length === 0) {
        return [ defaultTestFailure ];
    }

    const first = failures[0];

    if (first === undefined) {
        return [ defaultTestFailure ];
    }

    return [ first, ...failures.slice(1) ];
}

function buildFailOutcome(overrides: FailOutcomeOverrides): TestOutcome {
    if (overrides.failures !== undefined) {
        return {
            failures: buildTestFailures(overrides.failures),
            kind: 'fail'
        };
    }

    const assertionFailureOverrides = overrides.checks === undefined ? {} : { checks: overrides.checks };

    return {
        failures: [ buildAssertionTestFailure(assertionFailureOverrides) ],
        kind: 'fail'
    };
}

function buildInconclusiveOutcome(overrides: InconclusiveOutcomeOverrides): TestOutcome {
    return { kind: 'inconclusive', reason: overrides.reason ?? 'Inconclusive' };
}

function buildSkipOutcome(overrides: SkipOutcomeOverrides): TestOutcome {
    return { kind: 'skip', reason: overrides.reason ?? 'Skipped' };
}

function buildOutcome(overrides: TestOutcomeOverrides = {}): TestOutcome {
    if (overrides.kind === 'fail') {
        return buildFailOutcome(overrides);
    }

    if (overrides.kind === 'inconclusive') {
        return buildInconclusiveOutcome(overrides);
    }

    if (overrides.kind === 'skip') {
        return buildSkipOutcome(overrides);
    }

    return { kind: 'pass' };
}

function buildPerTestVerdict(
    overrides: PerTestResultOverrides,
    outcome: TestOutcome | null
): RunResult['perTest'][number]['verdict'] {
    return overrides.verdict ?? outcome?.kind ?? 'crashed';
}

function buildPerTestOutcome(overrides: PerTestResultOverrides): TestOutcome | null {
    if (overrides.outcome === null) {
        return null;
    }

    return buildOutcome(overrides.outcome);
}

function buildPerTestResult(overrides: PerTestResultOverrides = {}): RunResult['perTest'][number] {
    const outcome = buildPerTestOutcome(overrides);
    const id = overrides.id ?? defaultCaseId;

    return singleAttemptResult(
        {
            definitionLocations: overrides.definitionLocations ?? [ defaultLocation ],
            id,
            outcome,
            verdict: buildPerTestVerdict(overrides, outcome),
            workId: overrides.workId ?? createDefaultWorkId(id),
            durationMicroseconds: overrides.durationMicroseconds ?? 0
        },
        { index: 0 }
    );
}

function buildOrphanedNode(overrides: OrphanedNodeOverrides = {}): OrphanedNode {
    return {
        definitionLocations: overrides.definitionLocations ?? [ defaultLocation ],
        file: overrides.file === undefined ? 'source/example.test.ts' : overrides.file,
        kind: overrides.kind ?? 'test',
        title: overrides.title ?? 'orphaned test'
    };
}

function buildRunnerErrorAttribution(overrides: RunnerErrorOverrides): Pick<
    RunnerError,
    'attributedTo' | 'attributedToAttempt' | 'attributedToWork'
> {
    return {
        attributedToAttempt: overrides.attributedToAttempt ?? null,
        attributedTo: overrides.attributedTo ?? null,
        attributedToWork: overrides.attributedToWork ?? null
    };
}

function buildRunnerError(overrides: RunnerErrorOverrides = {}): RunnerError {
    return {
        ...buildRunnerErrorAttribution(overrides),
        cause: overrides.cause ?? null,
        diagnostics: overrides.diagnostics ?? [],
        message: overrides.message ?? 'Runner error',
        subtype: overrides.subtype ?? 'crash'
    };
}

function buildOrphanedNodes(overrides: readonly OrphanedNodeOverrides[] | undefined): readonly OrphanedNode[] {
    return (overrides ?? emptyOrphanedNodeOverrides).map(buildOrphanedNode);
}

function buildPerTestResults(overrides: readonly PerTestResultOverrides[] | undefined): RunResult['perTest'] {
    return (overrides ?? emptyPerTestResultOverrides).map(buildPerTestResult);
}

function buildRunnerErrors(overrides: readonly RunnerErrorOverrides[] | undefined): readonly RunnerError[] {
    return (overrides ?? emptyRunnerErrorOverrides).map(buildRunnerError);
}

function buildSummary(overrides: Readonly<Partial<RunSummary>> | undefined): RunSummary {
    return {
        ...defaultSummary,
        ...overrides
    };
}

function buildRunStatus(
    overrides: RunResultOverrides,
    summary: RunSummary,
    runnerErrors: readonly RunnerError[]
): RunResult['status'] {
    return overrides.status ?? runStatusFromPlan(
        summary,
        runnerErrors,
        overrides.planStatus ?? defaultRunResultValues.planStatus
    );
}

function buildRunResult(overrides: RunResultOverrides = {}): RunResult {
    const runnerErrors = buildRunnerErrors(overrides.runnerErrors);
    const summary = buildSummary(overrides.summary);
    const timings = overrides.timings ?? summaryRunTimings({
        testExecutionWallTimeMicroseconds: 0,
        totalWallTimeMicroseconds: overrides.totalWallTimeMicroseconds ?? 0
    });
    const values = {
        ...defaultRunResultValues,
        ...overrides,
        timings
    };

    return {
        preparationFacts: null,
        baselineReports: [],
        resourceChecks: [],
        resourceVersions: [],
        artifacts: values.artifacts,
        bySuite: values.bySuite,
        leakDiagnostics: values.leakDiagnostics,
        orphans: buildOrphanedNodes(overrides.orphans),
        perTest: buildPerTestResults(overrides.perTest),
        planStatus: values.planStatus,
        processUsage: values.processUsage,
        runnerErrors,
        status: buildRunStatus(overrides, summary, runnerErrors),
        summary,
        timings: values.timings
    };
}

export const runResultFactory = {
    build: buildRunResult
};
