import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import type { CaseId, WorkId } from '../test-backbone/identity.ts';
import type { TestAnnotations } from '../test-backbone/test-data.ts';
import type { TestPlanCase, TestPlanSuitePathEntry } from '../test-backbone/test-plan.ts';
import type { TestDebugArtifact } from './run-artifact.ts';
import type {
    RunReport,
    RunResult,
    RunnerError,
    RunArtifact,
    PropertyCaseEvidence,
    TestOutcome,
    TestVerdict
} from './run-result.ts';
import type { BenchmarkExecutionResult } from './benchmark-result.ts';
import type { OptionalReporterOutput, OutputIntentRole } from './reporter-output.ts';
import type { ReportingContext } from './reporting-context.ts';

const reporterBrand = Symbol.for('@overkill-dev/engine/reporter');

export type RunFacts = Readonly<Record<string, unknown>>;
export type RawStandardOutputSinkDeclaration = {
    readonly kind: 'stderr-raw' | 'stdout-raw';
};

const managedStandardOutputSinkKinds = [
    'stderr-managed-primary',
    'stderr-managed-supplemental',
    'stdout-managed-primary',
    'stdout-managed-supplemental'
] as const;

type ManagedStandardOutputSinkKind = typeof managedStandardOutputSinkKinds[number];
const managedStandardOutputSinkKindNames: readonly string[] = managedStandardOutputSinkKinds;

export type ManagedStandardOutputSinkDeclaration = {
    readonly kind: ManagedStandardOutputSinkKind;
};

export type FileSinkDeclaration = {
    readonly kind: 'file';
    readonly path: string;
};

export type DirectorySinkDeclaration = {
    readonly kind: 'directory';
    readonly path: string;
};

export type MemorySinkDeclaration = {
    readonly kind: 'memory';
};

export type StreamSinkDeclaration = {
    readonly kind: 'stream';
    readonly provided: WritableStream<unknown>;
};

type FileSystemSinkDeclaration = DirectorySinkDeclaration | FileSinkDeclaration;
type PrivateSinkDeclaration = MemorySinkDeclaration | StreamSinkDeclaration;
export type StandardOutputSinkDeclaration = ManagedStandardOutputSinkDeclaration | RawStandardOutputSinkDeclaration;
type ReporterSinkDeclaration = FileSystemSinkDeclaration | StandardOutputSinkDeclaration;

export type SinkDeclaration = PrivateSinkDeclaration | ReporterSinkDeclaration;
type NonManagedSinkDeclaration = Exclude<SinkDeclaration, ManagedStandardOutputSinkDeclaration>;
type ManagedSinkAt1 = readonly [ManagedStandardOutputSinkDeclaration, ...SinkDeclaration[]];
type ManagedSinkAt2 = readonly [
    NonManagedSinkDeclaration,
    ManagedStandardOutputSinkDeclaration,
    ...SinkDeclaration[]
];
type ManagedSinkAt3 = readonly [
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    ManagedStandardOutputSinkDeclaration,
    ...SinkDeclaration[]
];
type ManagedSinkAt4 = readonly [
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    ManagedStandardOutputSinkDeclaration,
    ...SinkDeclaration[]
];
type ManagedSinkAt5 = readonly [
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    ManagedStandardOutputSinkDeclaration,
    ...SinkDeclaration[]
];
type ManagedSinkAt6 = readonly [
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    NonManagedSinkDeclaration,
    ManagedStandardOutputSinkDeclaration,
    ...SinkDeclaration[]
];
type ManagedSinkAt1To3 = ManagedSinkAt1 | ManagedSinkAt2 | ManagedSinkAt3;
type ManagedSinkAt4To6 = ManagedSinkAt4 | ManagedSinkAt5 | ManagedSinkAt6;
type ManagedStandardOutputSinkTuple = ManagedSinkAt1To3 | ManagedSinkAt4To6;

export class ReporterSinkConflictError extends Error {
    public constructor(message: string, options?: Readonly<ErrorOptions>) {
        super(message, options);
        this.name = 'ReporterSinkConflictError';
    }
}

type RunStartReporterEvent = {
    readonly facts: RunFacts;
    readonly kind: 'run-start';
    readonly root: {
        readonly annotations: TestAnnotations;
        readonly title: string;
    };
    readonly startedAt: string;
};

type RunEndReporterEvent = {
    readonly kind: 'run-end';
    readonly result: RunResult;
};

type RunnerErrorReporterEvent = {
    readonly error: RunnerError;
    readonly kind: 'runner-error';
};

type SuiteStartReporterEvent = {
    readonly kind: 'suite-start';
    readonly suitePath: readonly TestPlanSuitePathEntry[];
};

type SuiteEndReporterEvent = {
    readonly kind: 'suite-end';
    readonly suitePath: readonly TestPlanSuitePathEntry[];
};

type TestStartReporterEvent = {
    readonly attempt: number;
    readonly case: CaseId;
    readonly definitionLocations: TestPlanCase['definitionLocations'];
    readonly kind: 'test-start';
    readonly suitePath: TestPlanCase['suitePath'];
    readonly workId: WorkId;
};

type TestProgressReporterEvent = {
    readonly attempt: number;
    readonly case: CaseId;
    readonly definitionLocations: TestPlanCase['definitionLocations'];
    readonly kind: 'test-progress';
    readonly note: string;
    readonly suitePath: TestPlanCase['suitePath'];
    readonly workId: WorkId;
};

type TestEndReporterEvent = {
    readonly property: PropertyCaseEvidence | null;
    readonly benchmark: BenchmarkExecutionResult | null;
    readonly completion: 'final' | 'retry';
    readonly attempt: number;
    readonly artifacts: readonly RunArtifact[];
    readonly case: CaseId;
    readonly definitionLocations: TestPlanCase['definitionLocations'];
    readonly kind: 'test-end';
    readonly outcome: TestOutcome | null;
    readonly suitePath: TestPlanCase['suitePath'];
    readonly verdict: TestVerdict;
    readonly durationMicroseconds: number;
    readonly workId: WorkId;
};

type BenchmarkProgressReporterEvent = {
    readonly benchmark: BenchmarkExecutionResult;
    readonly attempt: number;
    readonly case: CaseId;
    readonly definitionLocations: TestPlanCase['definitionLocations'];
    readonly kind: 'benchmark-progress';
    readonly suitePath: TestPlanCase['suitePath'];
    readonly workId: WorkId;
};

type PropertyProgressReporterEvent = {
    readonly attempt: number;
    readonly case: CaseId;
    readonly definitionLocations: TestPlanCase['definitionLocations'];
    readonly suitePath: TestPlanCase['suitePath'];
    readonly workId: WorkId;
    readonly kind: 'property-progress';
    readonly property: PropertyCaseEvidence;
};

type RunReporterEvent = RunEndReporterEvent | RunnerErrorReporterEvent | RunStartReporterEvent;
type SuiteReporterEvent = SuiteEndReporterEvent | SuiteStartReporterEvent;
type TestReporterEvents = {
    readonly property: PropertyProgressReporterEvent;
    readonly benchmark: BenchmarkProgressReporterEvent;
    readonly end: TestEndReporterEvent;
    readonly progress: TestProgressReporterEvent;
    readonly start: TestStartReporterEvent;
};
type TestReporterEvent = TestReporterEvents[keyof TestReporterEvents];

export type ReporterEvent = RunReporterEvent | SuiteReporterEvent | TestReporterEvent | {
    readonly kind: 'debug-checkpoint';
    readonly artifact: TestDebugArtifact;
} | { readonly kind: 'resource-check-progress'; readonly snapshot: ResourceCheckSnapshot; };

type ManagedStandardOutputSinkPresence<
    FirstSink extends SinkDeclaration,
    RemainingSinks extends readonly SinkDeclaration[]
> = FirstSink extends ManagedStandardOutputSinkDeclaration ? true
    : TupleIncludesManagedStandardOutputSink<RemainingSinks>;

type FirstDeclaredSink<Sinks extends readonly SinkDeclaration[]> = Sinks extends readonly [
    infer FirstSink extends SinkDeclaration,
    ...SinkDeclaration[]
] ? FirstSink
    : never;

type RemainingDeclaredSinks<Sinks extends readonly SinkDeclaration[]> = Sinks extends readonly [
    SinkDeclaration,
    ...infer RemainingSinks extends readonly SinkDeclaration[]
] ? RemainingSinks
    : never;

type TupleIncludesManagedStandardOutputSink<Sinks extends readonly SinkDeclaration[]> = Sinks extends readonly []
    ? false
    : ManagedStandardOutputSinkPresence<FirstDeclaredSink<Sinks>, RemainingDeclaredSinks<Sinks>>;

type HasManagedStandardOutputSink<Sinks extends readonly SinkDeclaration[]> = number extends Sinks['length'] ? false
    : TupleIncludesManagedStandardOutputSink<Sinks>;

type BaseRealTimeReporter<Sinks extends readonly SinkDeclaration[]> = {
    readonly dispose: (() => Promise<void> | void) | null;
    readonly kind: 'real-time';
    readonly name: string;
    readonly sinks: Sinks;
};

type ManagedOutputEventCallback = (
    event: ReporterEvent
) => OptionalReporterOutput | Promise<OptionalReporterOutput>;

type ManagedOutputFinishCallback = (
    report: RunReport
) => OptionalReporterOutput | Promise<OptionalReporterOutput>;

type RealTimeReporterWithOutput<Sinks extends readonly SinkDeclaration[]> = BaseRealTimeReporter<Sinks> & {
    readonly onEvent: ManagedOutputEventCallback;
    readonly onFinish: ManagedOutputFinishCallback | null;
};

type RealTimeReporterWithoutOutput<Sinks extends readonly SinkDeclaration[]> = BaseRealTimeReporter<Sinks> & {
    readonly onEvent: (event: ReporterEvent) => Promise<void> | void;
    readonly onFinish: ((report: RunReport) => Promise<void> | void) | null;
};

type BaseFinalResultReporter<Sinks extends readonly SinkDeclaration[]> = {
    readonly dispose: (() => Promise<void> | void) | null;
    readonly kind: 'final-result';
    readonly name: string;
    readonly sinks: Sinks;
};

type ManagedOutputResultCallback = (
    report: RunReport
) => OptionalReporterOutput | Promise<OptionalReporterOutput>;

type FinalResultReporterWithOutput<Sinks extends readonly SinkDeclaration[]> = BaseFinalResultReporter<Sinks> & {
    readonly onResult: ManagedOutputResultCallback;
};

type FinalResultReporterWithoutOutput<Sinks extends readonly SinkDeclaration[]> = BaseFinalResultReporter<Sinks> & {
    readonly onResult: (report: RunReport) => Promise<void> | void;
};

export type RealTimeReporter<Sinks extends readonly SinkDeclaration[] = readonly SinkDeclaration[]> =
    HasManagedStandardOutputSink<Sinks> extends true ? RealTimeReporterWithOutput<Sinks>
        : RealTimeReporterWithoutOutput<Sinks>;

export type FinalResultReporter<Sinks extends readonly SinkDeclaration[] = readonly SinkDeclaration[]> =
    HasManagedStandardOutputSink<Sinks> extends true ? FinalResultReporterWithOutput<Sinks>
        : FinalResultReporterWithoutOutput<Sinks>;

type OutputFinalReporter = FinalResultReporterWithOutput<ManagedStandardOutputSinkTuple>;
type OutputRealTimeReporter = RealTimeReporterWithOutput<ManagedStandardOutputSinkTuple>;
type SideEffectFinalReporter = FinalResultReporterWithoutOutput<readonly SinkDeclaration[]>;
type SideEffectRealTimeReporter = RealTimeReporterWithoutOutput<readonly SinkDeclaration[]>;
type OutputReporter = OutputFinalReporter | OutputRealTimeReporter;
type SideEffectReporter = SideEffectFinalReporter | SideEffectRealTimeReporter;

export type Reporter = OutputReporter | SideEffectReporter;
type ReporterDefinition<ReporterValue extends Reporter> = (context: ReportingContext) => ReporterValue;
export type DefinedReporter<ReporterValue extends Reporter = Reporter> = ReporterDefinition<ReporterValue> & {
    readonly [reporterBrand]: true;
};

const reporterRequirementsBrand = Symbol.for('@overkill-dev/engine/reporter-requirements');
type RequiredReporterDefinition<ReporterValue extends Reporter> = {
    readonly createReporter: ReporterDefinition<ReporterValue>;
    readonly validateRunFacts: (facts: RunFacts) => void;
};
type RequiredDefinedReporter = DefinedReporter & {
    readonly [reporterRequirementsBrand]: (facts: RunFacts) => void;
};

export function defineReporter<ReporterValue extends Reporter>(
    definition: ReporterDefinition<ReporterValue> | RequiredReporterDefinition<ReporterValue>
): DefinedReporter<ReporterValue> {
    if (typeof definition === 'function') {
        return Object.assign(definition, { [reporterBrand]: true as const });
    }
    return Object.assign(definition.createReporter, {
        [reporterBrand]: true as const,
        [reporterRequirementsBrand]: definition.validateRunFacts
    });
}

const synchronousEventReporters = new WeakSet<Reporter>();

export function defineSynchronousEventReporter(
    name: string,
    onEvent: (event: ReporterEvent) => undefined
): DefinedReporter {
    return defineReporter(function createEventReporter() {
        const reporter: SideEffectRealTimeReporter = {
            dispose: null,
            kind: 'real-time',
            name,
            onEvent,
            onFinish: null,
            sinks: [ { kind: 'memory' } ]
        };
        synchronousEventReporters.add(reporter);
        return reporter;
    });
}

export function isSynchronousEventReporter(reporter: Reporter): boolean {
    return synchronousEventReporters.has(reporter);
}

function hasReporterRequirements(reporter: DefinedReporter): reporter is RequiredDefinedReporter {
    return Object.hasOwn(reporter, reporterRequirementsBrand);
}

export function validateReporterRunFacts(reporter: DefinedReporter, facts: RunFacts): void {
    if (hasReporterRequirements(reporter)) {
        reporter[reporterRequirementsBrand](facts);
    }
}

export function isReporter(value: unknown): value is DefinedReporter {
    return typeof value === 'function' && Object.hasOwn(value, reporterBrand);
}

type ClaimedSink = {
    readonly mode: 'managed' | 'raw';
    readonly role: OutputIntentRole | null;
};

function pathSinkKey(sink: DirectorySinkDeclaration | FileSinkDeclaration): string {
    return `path:${sink.path}`;
}

function standardOutputStream(sink: StandardOutputSinkDeclaration): 'stderr' | 'stdout' {
    return sink.kind.startsWith('stderr') ? 'stderr' : 'stdout';
}

function isManagedStandardOutputSink(sink: SinkDeclaration): sink is ManagedStandardOutputSinkDeclaration {
    return managedStandardOutputSinkKindNames.includes(sink.kind);
}

function standardOutputRole(sink: ManagedStandardOutputSinkDeclaration): OutputIntentRole {
    if (sink.kind.endsWith('primary')) {
        return 'primary';
    }

    return 'supplemental';
}

function standardOutputSinkConflict(stream: 'stderr' | 'stdout'): ReporterSinkConflictError {
    return new ReporterSinkConflictError(`Reporter sink conflict: ${stream} is claimed by incompatible reporters.`);
}

function nextClaimedStandardOutputRole(
    existingSink: ClaimedSink | undefined,
    sink: ManagedStandardOutputSinkDeclaration
): OutputIntentRole {
    return existingSink?.role === 'primary' ? 'primary' : standardOutputRole(sink);
}

function claimStandardOutputSink(
    claimedSinks: ReadonlyMap<string, ClaimedSink>,
    key: 'stderr' | 'stdout',
    sink: ClaimedSink
): ReadonlyMap<string, ClaimedSink> {
    const updatedSinks = new Map(claimedSinks);

    return updatedSinks.set(key, sink);
}

function validateRawStandardOutputSink(
    claimedSinks: ReadonlyMap<string, ClaimedSink>,
    sink: RawStandardOutputSinkDeclaration
): ReadonlyMap<string, ClaimedSink> {
    const key = standardOutputStream(sink);

    if (claimedSinks.has(key)) {
        throw standardOutputSinkConflict(key);
    }

    return claimStandardOutputSink(claimedSinks, key, { mode: 'raw', role: null });
}

function validateManagedStandardOutputSink(
    claimedSinks: ReadonlyMap<string, ClaimedSink>,
    sink: ManagedStandardOutputSinkDeclaration
): ReadonlyMap<string, ClaimedSink> {
    const key = standardOutputStream(sink);
    const existingSink = claimedSinks.get(key);
    const sinkRole = standardOutputRole(sink);

    const isRawExistingSinkMode = existingSink?.mode === 'raw';
    if (isRawExistingSinkMode || sinkRole === 'primary' && existingSink?.role === 'primary') {
        throw standardOutputSinkConflict(key);
    }

    return claimStandardOutputSink(claimedSinks, key, {
        mode: 'managed',
        role: nextClaimedStandardOutputRole(existingSink, sink)
    });
}

function validatePathSink(
    claimedSinks: ReadonlyMap<string, ClaimedSink>,
    sink: DirectorySinkDeclaration | FileSinkDeclaration
): ReadonlyMap<string, ClaimedSink> {
    const key = pathSinkKey(sink);

    if (claimedSinks.has(key)) {
        throw new ReporterSinkConflictError(
            `Reporter sink conflict: path "${sink.path}" is claimed by multiple reporters.`
        );
    }

    const updatedSinks = new Map(claimedSinks);

    return updatedSinks.set(key, {
        mode: 'raw',
        role: null
    });
}

function validateReporterSink(
    claimedSinks: ReadonlyMap<string, ClaimedSink>,
    sink: SinkDeclaration
): ReadonlyMap<string, ClaimedSink> {
    if (sink.kind === 'stdout-raw' || sink.kind === 'stderr-raw') {
        return validateRawStandardOutputSink(claimedSinks, sink);
    }
    if (isManagedStandardOutputSink(sink)) {
        return validateManagedStandardOutputSink(claimedSinks, sink);
    }
    if (sink.kind === 'file' || sink.kind === 'directory') {
        return validatePathSink(claimedSinks, sink);
    }

    return claimedSinks;
}

export function validateReporterSinks(reporters: readonly Reporter[]): void {
    let claimedSinks: ReadonlyMap<string, ClaimedSink> = new Map();

    for (const reporter of reporters) {
        for (const sink of reporter.sinks) {
            claimedSinks = validateReporterSink(claimedSinks, sink);
        }
    }
}
