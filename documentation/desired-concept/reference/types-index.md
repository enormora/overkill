# Types Index

## Purpose

A canonical sketch of every TypeScript type referenced from more than one
concept doc.

This file exists so reviewers do not have to chase types across the doc
set, and so authoring documentation can cite a single source instead of
re-stating fields.

The shapes here are concept-level sketches. The public family API signatures in
[Executable Test Families](../architecture/test-families.md) are normative and
take precedence over these projections. The actual package types may add fields. If a type's canonical definition lives in a
domain doc, that doc is named under the sketch.

## Status

Reference-first: the main sections below are lookup sketches for settled
cross-doc concepts. Any remaining placeholders are isolated at the end so
the doc does not blur canonical shared types with illustrative sample names.

## Identity

```ts
type TestId = {
    readonly file: string | null; // canonical source file path, repository-relative; null when unknown to engine
    readonly suite: ReadonlyArray<string>; // ordered visible suite titles, top-level suite to leaf
    readonly title: string; // test title within its parent
};

type CaseId = TestId & {
    readonly params: string | null; // canonical case key for parameterized tests
};

type RuntimeDimensions = Readonly<Record<string, string>>;

type BodyTarget = 'browser-document' | 'host';

type RuntimeId = {
    readonly bodyTarget: BodyTarget | null; // null: the runtime states no requirement
    readonly name: string; // 'chromium', 'node', 'deterministic-api', ...
    readonly dimensions: RuntimeDimensions;
    readonly scenarios: Readonly<Record<string, string>>;
    readonly variantId: string | null;
};

type WorkloadId = {
    readonly name: string;
    readonly params: Readonly<Record<string, string>>;
};

type WorkId = {
    readonly case: CaseId;
    readonly runtimes: readonly RuntimeId[];
    readonly workload: WorkloadId | null;
    readonly familyVariant: {
        readonly family: TestFamilyId;
        readonly key: string;
    } | null;
};

type WorkUnitId = {
    readonly mode: 'file' | 'case' | 'group';
    readonly key: string;
    readonly runtimes: readonly RuntimeId[];
    readonly workload: WorkloadId | null;
    readonly familyVariant: WorkId['familyVariant'];
};

type AttemptId = { readonly index: number; }; // 0-indexed

type ArtifactSubtype =
    'content-snapshot' |
    'visual-snapshot' |
    'terminal-snapshot' |
    'performance-baseline' |
    'witness' |
    'log-capture' |
    'coverage' |
    'trace' |
    'debug';

type ArtifactScope =
    { readonly kind: 'run'; } |
    { readonly kind: 'case'; readonly case: CaseId; };

type ArtifactId = {
    readonly scope: ArtifactScope;
    readonly runtimes: readonly RuntimeId[];
    readonly workload: WorkloadId | null;
    readonly attempt?: AttemptId;
    readonly subtype: ArtifactSubtype;
    readonly familyVariant: WorkId['familyVariant'];
};

type CapturedOutputArtifact = {
    readonly id: ArtifactId & { readonly subtype: 'log-capture'; };
    readonly source: 'boundary-captured' | 'instrumented';
    readonly payload: {
        readonly kind: 'captured-output';
        readonly stream: 'stdout' | 'stderr';
        readonly text: string;
        readonly byteLength: number;
        readonly capturedAtMicroseconds: number;
        readonly truncated: boolean;
    };
    readonly attribution:
        { readonly confidence: 'active-case'; readonly activeCases: ReadonlyArray<CaseId>; } |
        { readonly confidence: 'concurrent-active'; readonly activeCases: ReadonlyArray<CaseId>; } |
        { readonly confidence: 'run-level'; readonly activeCases: readonly []; };
};

type CoverageArtifact = {
    readonly id: ArtifactId & {
        readonly scope: { readonly kind: 'run'; };
        readonly subtype: 'coverage';
    };
    readonly source: 'v8-native';
    readonly payload: {
        readonly completeness: 'complete';
        readonly directory: string;
        readonly kind: 'coverage';
        readonly rawDataDirectory: string;
        readonly reports: ReadonlyArray<{
            readonly format: 'html' | 'json' | 'lcov' | 'text' | 'v8';
            readonly path: string;
        }>;
        readonly summary: {
            readonly branches: { readonly covered: number; readonly total: number; };
            readonly functions: { readonly covered: number; readonly total: number; };
            readonly lines: { readonly covered: number; readonly total: number; };
        };
    };
};
```

Canonical: [Artifact Identity](../architecture/artifact-identity.md).

## Test Tree And Test Data

```ts
declare const testNodeBrand: unique symbol;

type TestNode = (TestCase | Suite | Table) & {
    readonly [testNodeBrand]: true;
};

type TestRoot = {
    readonly kind: 'root';
    readonly title: string;
    readonly annotations?: TestAnnotationsInput;
    readonly controls?: TestControlsInput;
    readonly children: ReadonlyArray<TestNode>;
};

type TestCase = {
    readonly kind: 'test';
    readonly title: string;
    readonly annotations?: TestAnnotationsInput;
    readonly controls?: TestControlsInput;
    readonly definitionLocations: NonEmptyReadonlyArray<SourceLocation>;
    readonly execution:
        { readonly body: TestBody; readonly bodyMode: 'builder'; readonly kind: 'body'; } |
        { readonly body: ThrowingTestBody; readonly bodyMode: 'throwing'; readonly kind: 'body'; } |
        { readonly kind: 'skip'; readonly reason: string; };
};

type Suite = {
    readonly kind: 'suite';
    readonly title: string;
    readonly annotations?: TestAnnotationsInput;
    readonly controls?: TestControlsInput;
    readonly definitionLocations: NonEmptyReadonlyArray<SourceLocation>;
    readonly children: ReadonlyArray<TestNode>;
};

type Table = {
    readonly kind: 'table';
    readonly title: string;
    readonly annotations?: TestAnnotationsInput;
    readonly controls?: TestControlsInput;
    readonly definitionLocations: NonEmptyReadonlyArray<SourceLocation>;
    readonly cases: ReadonlyArray<TableCase>;
};

type TableCase = {
    readonly title: string;
    readonly annotations?: TestAnnotationsInput;
    readonly controls?: TestControlsInput;
    readonly parameters: unknown;
    readonly body: TestBody;
};

type TestAnnotationsInput = {
    readonly ownership?: readonly string[];
    readonly tags?: readonly string[];
};

type TestAnnotations = {
    readonly ownership: readonly string[];
    readonly tags: readonly string[];
};

type TestControlsInput = {
    readonly capture?: CaptureMode;
    readonly duplicateExecution?: 'forbidden' | 'idempotent';
    readonly timeoutMilliseconds?: number;
};

type TestControls = {
    readonly capture: CaptureMode | null;
    readonly duplicateExecution: 'forbidden' | 'idempotent' | null;
    readonly timeoutMilliseconds: number | null;
};

type AuthoringAnnotations = {
    readonly ownership?: readonly string[];
    readonly tags?: readonly string[];
};

type AuthoringControls = {
    readonly capture?: CaptureMode;
    readonly timeoutMilliseconds?: number;
};

type TestFamilyId = string;

type FamilyValue = import('@overkill-dev/engine').FamilyValue;

type TestFamily<Settings extends FamilyValue> = import('@overkill-dev/engine').TestFamily<Settings>;

type CaptureMode = 'buffered' | 'live';

type ProfileName = string;

type BaselineSubtype = 'content-snapshot' | 'visual-snapshot' | 'terminal-snapshot' | 'performance-baseline';

// Closed enumeration; see microtests-and-capabilities.md §
// Capability Defaults for the canonical definition. New capabilities
// require an explicit addition.
type Capability = 'fs-read' | 'fs-write' | 'net' | 'child-process' | 'worker' | 'addon' | 'wasi' | 'process-exit';
```

Canonical: [Tests As Values](../authoring/tests-as-values.md) for `TestNode`/`TestCase`/`Suite`/`Table`,
[Test Data And Selection](../architecture/test-data-and-selection.md) for test data, [Glossary](./glossary.md) for the
enumerations.

`TestFamily<Settings>` is an executable definition; `TestFamilyId` is its stable
serialized identity. The family contract is defined in
[Executable Test Families](../architecture/test-families.md).
`ProjectFamilyProfileConfig<Family>` is the typed imported-family input below;
`DefinedFamilyProfile` is its validated normalized representation. Built-in
profile literals are aliases resolved to definitions, not an extensible string
registry. The runner's family identity uses the same `TestFamilyId` type.

`TestNode` is engine-branded. Shape-compatible plain objects are not valid
run inputs unless they were created by engine-owned constructors.

## Outcomes And Verdicts

```ts
type NonEmptyReadonlyArray<Item> = readonly [Item, ...(readonly Item[])];

type TestOutcome = Pass | Fail | Skip | Inconclusive;

type TestVerdict = TestOutcome['kind'] | 'crashed' | 'process-exhausted' | 'runtime-policy';

type Pass = { kind: 'pass'; };

type Fail = {
    kind: 'fail';
    failures: NonEmptyReadonlyArray<TestFailure>;
};

type Skip = { kind: 'skip'; reason: string; };

type Inconclusive = { kind: 'inconclusive'; reason: string; };

type TestFailure =
    ResourceCheckFailure |
    {
        readonly kind: 'assertion';
        readonly checks: NonEmptyReadonlyArray<FailedCheck>;
    } |
    {
        readonly kind: 'body-error';
        readonly error: {
            readonly message: string;
            readonly name: string;
            readonly stack: string | null;
            readonly thrown: unknown;
        };
    } |
    {
        readonly kind: 'cleanup-error';
        readonly error: {
            readonly message: string;
            readonly name: string;
            readonly stack: string | null;
            readonly thrown: unknown;
        };
    } |
    {
        readonly actual: unknown;
        readonly code:
            'invalid-assertion-context' |
            'invalid-assertion-protocol' |
            'invalid-assertion-reference' |
            'invalid-composite-result' |
            'invalid-plan' |
            'invalid-require-reference' |
            'no-assertions' |
            'pending-async-assertion' |
            'pending-in-flight-task' |
            'plan-mismatch' |
            'unobserved-in-flight-task';
        readonly expected: string;
        readonly kind: 'test-contract';
        readonly summary: string;
    };

type FailedCheckBase = {
    readonly actual: SerializedValue;
    readonly diff: Diff | null;
    readonly expected: SerializedValue;
    readonly id: string;
    readonly path: ReadonlyArray<DiffPathSegment>;
    readonly source: 'assert' | 'require';
    readonly sourceLocations: NonEmptyReadonlyArray<SourceLocation>;
    readonly summary: string;
};

type FailedCheck =
    (FailedCheckBase & {
        readonly kind: 'leaf';
    }) |
    (FailedCheckBase & {
        readonly children: NonEmptyReadonlyArray<FailedCheck>;
        readonly kind: 'composite';
    }) |
    (FailedCheckBase & {
        readonly error:
            {
                readonly message: string;
                readonly name: string;
                readonly stack: string | null;
                readonly thrown: unknown;
            } |
            {
                readonly message: string;
                readonly name: string;
                readonly stack: string | null;
                readonly thrown: SerializedValue;
                readonly thrownEncoding: 'serialized';
            };
        readonly kind: 'foreign';
        readonly label: string;
    });

type CompleteDiff =
    { kind: 'value'; expected: SerializedValue; actual: SerializedValue; } |
    { kind: 'string'; expected: string; actual: string; hunks: ReadonlyArray<Hunk>; } |
    { kind: 'object'; operations: ReadonlyArray<ObjectDiffOperation>; } |
    { kind: 'array'; operations: ReadonlyArray<ArrayDiffOperation>; } |
    { kind: 'map'; operations: ReadonlyArray<MapDiffOperation>; } |
    { kind: 'set'; operations: ReadonlyArray<SetDiffOperation>; } |
    {
        kind: 'binary';
        expectedSize: number;
        actualSize: number;
        expectedHash: string;
        actualHash: string;
        ranges: ReadonlyArray<ByteDiffRange>;
    };

type DiagnosticOmission = {
    readonly stage: 'serialization';
    readonly reason: 'collection-diff' | 'diff-input' | 'path-bytes' | 'stack-accessor';
    readonly limit: number | null;
};

type Diff = CompleteDiff | {
    readonly kind: 'partial';
    readonly preview: CompleteDiff | null;
    readonly omission: DiagnosticOmission;
};

type DiffPathSegment =
    { kind: 'property'; key: SerializedPropertyKey; } |
    { kind: 'index'; index: number; } |
    { kind: 'map-key'; key: SerializedValue; } |
    { kind: 'map-value'; key: SerializedValue; } |
    { kind: 'set-value'; value: SerializedValue; } |
    { kind: 'byte'; offset: number; };

type SerializedPropertyKey =
    { kind: 'string'; value: string; } |
    { kind: 'symbol'; value: string; };

type DiffOperation =
    { operation: 'add'; path: ReadonlyArray<DiffPathSegment>; value: SerializedValue; } |
    { operation: 'remove'; path: ReadonlyArray<DiffPathSegment>; value: SerializedValue; } |
    { operation: 'replace'; path: ReadonlyArray<DiffPathSegment>; from: SerializedValue; to: SerializedValue; };

type ObjectDiffOperation =
    DiffOperation |
    { operation: 'missing-property'; path: ReadonlyArray<DiffPathSegment>; value: SerializedValue; };

type ArrayDiffOperation =
    DiffOperation |
    { operation: 'missing-index'; index: number; value: SerializedValue; } |
    { operation: 'missing-member'; value: SerializedValue; };

type MapDiffOperation =
    DiffOperation |
    { operation: 'missing-entry'; key: SerializedValue; value: SerializedValue; };

type SetDiffOperation =
    Exclude<DiffOperation, { operation: 'replace'; }> |
    { operation: 'missing-member'; value: SerializedValue; };

type Hunk = {
    readonly expectedStart: number;
    readonly actualStart: number;
    readonly removed: ReadonlyArray<string>;
    readonly added: ReadonlyArray<string>;
};

type ByteDiffRange = {
    readonly offset: number;
    readonly expected: ReadonlyArray<number>;
    readonly actual: ReadonlyArray<number>;
};

type SerializedValue = unknown; // bounded JSON-compatible value with explicit truncation metadata when capped

type SourceLocation =
    {
        readonly column: number | null;
        readonly file: string;
        readonly kind: 'known';
        readonly line: number | null;
    } |
    { readonly kind: 'unknown'; };

type SourceLocationProvider = () => SourceLocation;
type ResolvableSourceLocation = SourceLocation | SourceLocationProvider;
```

Canonical: [Assertions And Results § The Protocol Shape](../authoring/assertions-and-results.md#the-protocol-shape) for `TestOutcome`,
[Assertions And Results](../authoring/assertions-and-results.md) for `TestFailure`/`FailedCheck`/`Diff`/`DiffOperation`/`Hunk`. The
`TestVerdict` reporter category is derived from outcome plus runner error state; see
[Glossary § Test Verdict](./glossary.md#test-verdict).

## Assertion Extensions And Error Matching

```ts
type OptionalFields<Shape, RequiredKey extends keyof Shape> = {
    readonly [ShapeKey in keyof Shape as ShapeKey extends RequiredKey ? never : ShapeKey]?: Shape[ShapeKey];
};

type RequiredField<Shape, RequiredKey extends keyof Shape> = {
    readonly [ShapeKey in RequiredKey]-?: Shape[ShapeKey];
};

type RequireAtLeastOne<Shape, Key extends keyof Shape = keyof Shape> = {
    readonly [RequiredKey in Key]: OptionalFields<Shape, RequiredKey> & RequiredField<Shape, RequiredKey>;
}[Key];

type ExactThrownMatcher = {
    readonly cause?: never;
    readonly code?: never;
    readonly exact: unknown;
    readonly message?: never;
    readonly name?: never;
    readonly type?: never;
};

type ErrorMatcher =
    RequireAtLeastOne<{
        readonly type: abstract new (...args: never[]) => Error;
        readonly message: string | RegExp;
        readonly code: string;
        readonly name: string;
        readonly cause: ThrownMatcher;
    }> &
    {
        readonly exact?: never;
    };

type ThrownMatcher = ExactThrownMatcher | ErrorMatcher;

type Assert = {
    throws<Body extends () => unknown>(
        body: ReturnType<Body> extends PromiseLike<unknown> ? never : Body,
        matcher: ThrownMatcher,
        options?: AssertionOptions
    ): void;

    rejects(
        thunk: () => PromiseLike<unknown>,
        matcher: ThrownMatcher,
        options?: AssertionOptions
    ): Promise<void>;
};

type AssertionExtension = {
    readonly name: string;
};

type ForeignAssertionBridge = {
    fromThrowable(label: string, body: () => void): unknown;
    fromRejectable(label: string, body: () => Promise<void>): Promise<unknown>;
};

type AssertionOptions = {
    readonly message: string;
};

type AssertionSource = 'assert' | 'require';

type EqualAssertionNode<Source extends AssertionSource = AssertionSource> = {
    readonly actual: unknown;
    readonly check: 'equal';
    readonly expected: unknown;
    readonly location: ResolvableSourceLocation;
    readonly message: string | null;
    readonly source: Source;
};

type TrueAssertionNode<Source extends AssertionSource = AssertionSource> = {
    readonly actual: unknown;
    readonly check: 'true';
    readonly location: ResolvableSourceLocation;
    readonly message: string | null;
    readonly source: Source;
};

type AssertAssertionNode = EqualAssertionNode<'assert'> | TrueAssertionNode<'assert'>;
type RequireAssertionNode = {
    readonly actual: unknown;
    readonly check: 'defined' | 'string';
    readonly location: ResolvableSourceLocation;
    readonly message: string | null;
    readonly source: 'require';
};
type AssertionNode = AssertAssertionNode | RequireAssertionNode;
type AssertionResult = AssertAssertionNode | NonEmptyReadonlyArray<AssertAssertionNode>;

type PrimitiveValueByType = {
    readonly bigint: bigint;
    readonly boolean: boolean;
    readonly null: null;
    readonly number: number;
    readonly string: string;
    readonly symbol: symbol;
    readonly undefined: undefined;
};
type PrimitiveValue = PrimitiveValueByType[keyof PrimitiveValueByType];
type IsAny<Value> = 0 extends Value & 1 ? true : false;
type DeepComparableKnownValue<Value> = [Extract<Value, PrimitiveValue>] extends [never] ? Value : never;
type DeepComparableUnknownValue<Value> = unknown extends Value ? unknown : DeepComparableKnownValue<Value>;
type DeepComparable<Value = unknown> = IsAny<Value> extends true ? never : DeepComparableUnknownValue<Value>;

type CompositeAssertionReference<Arguments extends readonly unknown[]> = unknown;
type NarrowingCompositeAssertionReference<Actual, Narrowed extends Actual, Arguments extends readonly unknown[]> =
    unknown;

type AssertAssertionFacade = {
    <Reference extends CompositeAssertionReference<readonly unknown[]>>(
        reference: Reference,
        ...arguments_: readonly unknown[]
    ): void | Promise<void>;
    readonly annotated: (message: string) => AssertAssertionFacade;
    readonly arrayContainsPartial: <Actual, Expected>(
        actual: readonly DeepComparable<Actual>[],
        expectedSubset: DeepComparable<Expected>
    ) => void;
    readonly deepEqual: <Actual, Expected>(
        actual: DeepComparable<Actual>,
        expected: DeepComparable<Expected>
    ) => void;
    readonly equal: (actual: unknown, expected: unknown) => void;
    readonly membersPartialDeepEqual: <Actual, Expected>(
        actual: readonly DeepComparable<Actual>[],
        expectedMembers: readonly DeepComparable<Expected>[]
    ) => void;
    readonly notDeepEqual: <Actual, Expected>(
        actual: DeepComparable<Actual>,
        expected: DeepComparable<Expected>
    ) => void;
    readonly partialDeepEqual: <Actual, Expected>(
        actual: DeepComparable<Actual>,
        expectedSubset: DeepComparable<Expected>
    ) => void;
    readonly true: (actual: unknown) => void;
};

type RequireAssertionFacade = {
    <Actual, Narrowed extends Actual, Arguments extends readonly unknown[]>(
        reference: NarrowingCompositeAssertionReference<Actual, Narrowed, Arguments>,
        actual: Actual,
        ...arguments_: Arguments
    ): asserts actual is Narrowed;
    readonly defined: <Value>(actual: Value) => asserts actual is NonNullable<Value>;
    readonly string: (actual: unknown) => asserts actual is string;
};

type TestScopeAssertContext = AssertAssertionFacade & {
    readonly collect: () => NonEmptyReadonlyArray<AssertAssertionNode>;
};

type InFlightTask<Value> = {
    readonly rejects: (matcher: ThrownMatcher) => Promise<void>;
    readonly wait: () => Promise<Value>;
};

type TestRandom = {
    readonly integer: (minimum: number, maximum: number) => number;
    readonly bytes: (length: number) => Uint8Array;
    readonly pick: <Value>(values: readonly Value[]) => Value;
    readonly uuid: () => string;
    readonly split: () => readonly [TestRandom, TestRandom];
};

type TestScope = {
    readonly debug: TestDebugScope;
    readonly seed: bigint;
    readonly random: TestRandom;
    readonly assert: TestScopeAssertContext;
    readonly cleanup: (callback: () => Promise<void> | void) => void;
    readonly drainMicrotasks: () => Promise<void>;
    readonly plan: (count: number) => void;
    readonly require: RequireAssertionFacade;
    readonly settleAsyncWork: () => Promise<void>;
    readonly signal: AbortSignal;
    readonly startInFlight: <Value>(operation: () => PromiseLike<Value>) => InFlightTask<Value>;
    readonly yieldToNextTurn: () => Promise<void>;
};

type BuilderTestBody = (scope: TestScope) => AssertionResult | Promise<AssertionResult>;

type ThrowingTestScope = {
    readonly debug: TestDebugScope;
    readonly seed: bigint;
    readonly random: TestRandom;
    readonly assert: AssertAssertionFacade;
    readonly require: RequireAssertionFacade;
    readonly signal: AbortSignal;
};

type ThrowingTestBody = (scope: ThrowingTestScope) => void | Promise<void>;

type TestBody = BuilderTestBody;

type RunIfMainOptions =
    {
        readonly outputRenderer?: DefinedOutputRenderer;
        readonly reporters?: ReadonlyArray<DefinedReporter>;
        readonly root?: {
            readonly annotations: AuthoringAnnotations;
            readonly controls: AuthoringControls;
            readonly name: string;
        };
    } |
    {
        readonly artifact: RunArtifactId;
        readonly kind: 'hedged-duplicate-conflict';
        readonly summary: string;
    };

type ThrowingTestDefinition = {
    readonly title: string;
    readonly annotations?: AuthoringAnnotations;
    readonly controls?: AuthoringControls;
    readonly body: ThrowingTestBody;
};

declare function throwingTest(title: string, body: ThrowingTestBody): TestCase;
declare function throwingTest(definition: ThrowingTestDefinition): TestCase;

type HarnessPartFactory<Part> = () => Part;

type HarnessPartFactories = Readonly<Record<string, HarnessPartFactory<unknown>>>;

type HarnessParts<Factories extends HarnessPartFactories> = {
    readonly [PartName in keyof Factories]: ReturnType<Factories[PartName]>;
};

type HarnessOverrides<Parts extends object> = {
    readonly [PartName in keyof Parts]?: Parts[PartName];
};

type ExactHarnessOverrides<Candidate extends object, Shape extends object> =
    Candidate &
    {
        readonly [PartName in Exclude<keyof Candidate, keyof Shape>]: never;
    };

type DefinedHarness<OverrideShape extends object, CreatedHarness> = {
    readonly create: {
        (): CreatedHarness;
        <Candidate extends OverrideShape>(overrides: ExactHarnessOverrides<Candidate, OverrideShape>): CreatedHarness;
    };
};

declare function defineHarness<OverrideShape extends object, CreatedHarness>(
    factory: (overrides: OverrideShape) => CreatedHarness
): DefinedHarness<OverrideShape, CreatedHarness>;

declare function defineHarness<Factories extends HarnessPartFactories, CreatedHarness>(
    partFactories: Factories,
    assemble: (parts: HarnessParts<Factories>) => CreatedHarness
): DefinedHarness<HarnessOverrides<HarnessParts<Factories>>, CreatedHarness>;

type TranscriptEntry = readonly [kind: string, ...values: readonly unknown[]];

type TranscriptEntryForKind<Entry extends TranscriptEntry, Kind extends Entry[0]> = Extract<
    Entry,
    readonly [Kind, ...readonly unknown[]]
>;

type TranscriptSinkSignature = (...parameters: readonly unknown[]) => undefined;

type TranscriptView<Entry extends TranscriptEntry = TranscriptEntry> = {
    readonly entryCount: number;
    readonly entries: readonly Entry[];
    readonly firstEntry: Entry | null;
    readonly lastEntry: Entry | null;
    readonly nthEntry: (index: number) => Entry | null;
};

type Transcript<Entry extends TranscriptEntry = TranscriptEntry> = TranscriptView<Entry> & {
    readonly record: (...entry: Entry) => void;
    readonly reset: () => void;
    readonly sink: <Kind extends Entry[0]>(
        kind: TranscriptEntryForKind<Entry, Kind>[0]
    ) => TestDouble<TranscriptSinkSignature>;
};

type DisposableTranscript<Entry extends TranscriptEntry = TranscriptEntry> = Disposable & Transcript<Entry> & {
    readonly dispose: () => void;
};

type AsyncDisposableTranscript<Entry extends TranscriptEntry = TranscriptEntry> =
    AsyncDisposable &
    Transcript<Entry> &
    {
        readonly asyncDispose: () => Promise<void>;
    };

declare function createTranscript<Entry extends TranscriptEntry = TranscriptEntry>(): Transcript<Entry>;

declare function recordSink<Entry extends TranscriptEntry = TranscriptEntry>(
    subscribe: (record: (...entry: Entry) => void) => () => unknown
): DisposableTranscript<Entry>;

declare function recordAsyncSink<Entry extends TranscriptEntry = TranscriptEntry>(
    subscribe: (record: (...entry: Entry) => void) => () => Promise<void>
): AsyncDisposableTranscript<Entry>;
```

Canonical: [Assertions And Results](../authoring/assertions-and-results.md).

## Reporters

```ts
type Reporter = RealTimeReporter | FinalResultReporter;

type DefinedReporter = (context: ReportingContext) => Reporter;

type ReportingContext = {
    readonly relativizeLocationPath: (location: Extract<SourceLocation, { readonly kind: 'known'; }>) => string;
};

type RealTimeReporter = {
    readonly dispose: (() => void | Promise<void>) | null;
    readonly kind: 'real-time';
    readonly name: string;
    readonly sinks: ReadonlyArray<SinkDeclaration>;
    onEvent(event: ReporterEvent): void | Promise<void>;
    onFinish: ((report: RunReport) => void | Promise<void>) | null;
};

type RunReport = {
    readonly context: {
        readonly id: string | null;
        readonly startedAt: string | null;
        readonly execution?: 'started' | 'completed' | 'interrupted' | 'not-started' | 'unknown';
        readonly facts: Readonly<Record<string, unknown>> | null;
    };
    readonly result: RunResult;
    readonly failureFollowUp?: ReadonlyArray<FailureFollowUp>;
};

type FinalResultReporter = {
    readonly dispose: (() => void | Promise<void>) | null;
    readonly kind: 'final-result';
    readonly name: string;
    readonly sinks: ReadonlyArray<SinkDeclaration>;
    onResult(report: RunReport): void | Promise<void>;
};

type SinkDeclaration =
    { readonly kind: 'stdout-raw'; } |
    { readonly kind: 'stderr-raw'; } |
    { readonly kind: 'stdout-managed-primary'; } |
    { readonly kind: 'stderr-managed-primary'; } |
    { readonly kind: 'stdout-managed-supplemental'; } |
    { readonly kind: 'stderr-managed-supplemental'; } |
    { readonly kind: 'file'; readonly path: string; } |
    { readonly kind: 'directory'; readonly path: string; } |
    { readonly kind: 'memory'; } |
    { readonly kind: 'stream'; readonly provided: WritableStream; };

type ReporterOutput = ReadonlyArray<OutputLineIntent>;

type OutputLineIntent = {
    readonly annotation: OutputIntentAnnotation | null;
    readonly kind: 'stdout-line' | 'stderr-line';
    readonly role: 'primary' | 'supplemental';
    readonly text: string;
};

type OutputIntentAnnotation = {
    readonly location: SourceLocation | null;
    readonly severity: 'error' | 'notice' | 'warning';
    readonly title: string | null;
};

type OutputRenderer = {
    render(intent: OutputLineIntent): string;
};

type DefinedOutputRenderer = (context: ReportingContext) => OutputRenderer;

declare function createOpenTelemetryReporter(): DefinedReporter;
```

Reporter method return types are conditional in the public TypeScript
contract. A reporter whose literal `sinks` tuple contains a managed stdout or
stderr sink may return `ReporterOutput` or `void`. Reporters without managed
stream sinks are side-effect-only and return only `void` or `Promise<void>`.

Canonical: [Reporters](../architecture/reporters.md).

## Run Request, Resolution, And Record

### Workload Definitions

```ts
import type { JsonObject, ReadonlyDeep } from 'type-fest';

type WorkloadParameters = ReadonlyDeep<JsonObject>;

type Workload<Name extends string, Parameters extends WorkloadParameters> = {
    readonly name: Name;
    readonly parameters: ReadonlyDeep<Parameters>;
    readonly id: WorkloadId;
};

declare function workload<const Name extends string, const Parameters extends WorkloadParameters>(
    name: Name,
    parameters: Parameters
): Workload<Name, Parameters>;

type WorkloadInput = {
    readonly id: WorkloadId;
    readonly parameters: WorkloadParameters;
};

type WorkloadTestCaseVariant =
    { readonly id: WorkloadId; readonly body: TestBody; } |
    (WorkloadInput & { readonly body: TestBody; });

type WorkloadTestCaseOptions = {
    readonly title: string;
    readonly annotations: TestAnnotationsInput;
    readonly controls: TestControlsInput;
    readonly definitionLocations: NonEmptyReadonlyArray<ResolvableSourceLocation>;
    readonly workloads: NonEmptyReadonlyArray<WorkloadTestCaseVariant>;
};

declare function createWorkloadTestCase(options: WorkloadTestCaseOptions): TestCase;
```

Workload descriptors carry a private factory brand omitted from this sketch.
The low-level constructor creates one logical case with distinct workload
work identities. Canonical: [Benchmarking](../authoring/benchmarking.md#benchmark-definition-model).

### Runner Contracts

Direct engine consumers can create builder body-backed `TestCase` values with
`createTestCase`, throwing body-backed values with `createThrowingTestCase`,
and visible skipped `TestCase` values with `createSkippedTestCase`. They attach
those values to a `TestRoot` with `createRoot`, build the executable `TestPlan`
with `createTestPlan(root)`, then pass it to
`execute(testPlan): Promise<RunResult>`. `TestRoot` carries run-level title,
annotations, and controls. It is not a `TestNode` and does not contribute to
`CaseId.suite`, `suitePath`, or `RunResult.bySuite`.

```ts
type NormalizedConfig = {
    readonly outputRenderer: DefinedOutputRenderer;
    readonly reporters: ReadonlyArray<DefinedReporter> | null;
    readonly loader: { readonly stripMode: 'strip-only'; readonly sourceMaps: boolean; };
    readonly profiles: Readonly<Record<ProfileName, ProfileConfig>>;
    readonly history: HistoryConfig;
    readonly runtimeStateDir: string | { readonly directory: string; readonly projectNamespace: string; } | null;
    readonly storageProjectRoot?: string | undefined;
};

type HistoryConfig = {
    readonly maxRunBytes: number | null;
    readonly maxStoreBytes: number | null;
    readonly detailedRunLimit: number;
    readonly successfulArtifactRunLimit: number;
    readonly failingArtifactRetentionDays: number;
    readonly runSummaryLimit: number;
    readonly runSummaryRetentionDays: number;
    readonly staleIdentityRetentionDays: number;
    readonly observationsPerIdentity: number;
    readonly automaticMaintenanceBudgetMilliseconds: number;
    readonly lockTimeoutMilliseconds: number;
    readonly staleLockMilliseconds: number;
};

type TimingCollectionMode = 'summary' | 'precise';

type TimingCollectionOverride = 'profile-default' | 'precise';

type TimingProfilePolicy = {
    readonly collection: TimingCollectionMode;
};

type RunRecordPersistenceMode = 'on-demand' | 'always';

type RunRecordProfilePolicy = {
    readonly persist: RunRecordPersistenceMode;
};

type ProfileConfig = BenchmarkProfileConfig | TestProfileConfig;

type TestProfileConfig =
    MicrotestProfileConfig |
    IntegrationProfileConfig |
    PropertyProfileConfig |
    DefinedFamilyProfile;

type MicrotestProfileConfig = {
    readonly testFamily: 'microtest';
    readonly files: ProfileFiles | null;
    readonly reporters?: ReadonlyArray<Reporter>;
    readonly execution?: MicrotestExecutionConfig;
    readonly processUsage?: ProcessUsagePolicy;
    readonly timeouts?: TimeoutPolicy;
    readonly timings: TimingProfilePolicy | null;
    readonly runRecords: RunRecordProfilePolicy;
    readonly coverage?: MicrotestCoveragePolicy;
};

type IntegrationProfileConfig = {
    readonly testFamily: 'integration';
    readonly files: ProfileFiles;
    readonly reporters?: ReadonlyArray<Reporter>;
    readonly execution?: IntegrationExecutionConfig;
    readonly processUsage?: ProcessUsagePolicy;
    readonly timeouts?: TimeoutPolicy;
    readonly timings: TimingProfilePolicy | null;
    readonly runRecords: RunRecordProfilePolicy;
};

type PropertyProfileConfig = {
    readonly testFamily: 'property';
    readonly files: ProfileFiles;
    readonly property: PropertyPolicy;
    readonly reporters?: ReadonlyArray<Reporter>;
    readonly execution?: MicrotestExecutionConfig;
    readonly processUsage?: ProcessUsagePolicy;
    readonly timeouts?: TimeoutPolicy;
    readonly timings: TimingProfilePolicy | null;
    readonly runRecords: RunRecordProfilePolicy;
    readonly coverage?: never;
};

type ProjectFamilyProfileConfig<Family extends DefinedTestFamily> =
    import('@overkill-dev/run').ProjectFamilyProfileConfig<Family>;

type DefinedTestFamily = import('@overkill-dev/engine').DefinedTestFamily;

type DefinedFamilyProfile = import('@overkill-dev/run').DefinedFamilyProfile;

type BenchmarkExecution =
    (
        Extract<IntegrationExecutionConfig, { processModel: 'supervised-process'; }> |
        (Extract<IntegrationExecutionConfig, { processModel: 'worker-pool'; }> & {
            readonly hedging: { readonly mode: 'off'; };
        })
    ) &
    { readonly scheduling: 'serial'; readonly maxConcurrency: 1; };

type BenchmarkPlacementFacts = import('@overkill-dev/run').BenchmarkPlacementFacts;
type BenchmarkPlacementLimit = import('@overkill-dev/run').BenchmarkPlacementLimit;
type BenchmarkHostPolicy = import('@overkill-dev/run').BenchmarkHostPolicy;
type BenchmarkHostLimits = import('@overkill-dev/run').BenchmarkHostLimits;
type BenchmarkHostAssessment = import('@overkill-dev/run').BenchmarkHostAssessment;
type BenchmarkHostSnapshot = import('@overkill-dev/run').BenchmarkHostSnapshot;

type BenchmarkGarbageCollectionPolicy = import('@overkill-dev/bench').BenchmarkGarbageCollectionPolicy;
type BenchmarkGarbageCollectionRequest = import('@overkill-dev/bench').BenchmarkGarbageCollectionRequest;
type BenchmarkGarbageCollectionResult = import('@overkill-dev/bench').BenchmarkGarbageCollectionResult;
type BenchmarkLifecyclePolicy = import('@overkill-dev/bench').BenchmarkLifecyclePolicy;
type ResolvedBenchmarkLifecyclePolicy = import('@overkill-dev/bench').ResolvedBenchmarkLifecyclePolicy;
type BenchmarkExecutionEnvironment = import('@overkill-dev/engine').BenchmarkExecutionEnvironment;
type CalibrationResource = import('@overkill-dev/bench').CalibrationResource;
type CalibrationSnapshot = import('@overkill-dev/bench').CalibrationSnapshot;
type CalibrationResult = import('@overkill-dev/bench').CalibrationResult;
type BenchmarkNormalizationEvidence = import('@overkill-dev/bench').BenchmarkNormalizationEvidence;
type CalibrationReferenceReport = import('@overkill-dev/bench').CalibrationReferenceReport;
type BenchmarkGarbageCollectionCapability = import('@overkill-dev/engine').BenchmarkGarbageCollectionCapability;

declare function resolveBenchmarkGarbageCollection(
    request: BenchmarkGarbageCollectionRequest,
    profile: BenchmarkGarbageCollectionPolicy
): BenchmarkGarbageCollectionPolicy;

type BenchmarkProfileConfig = {
    readonly garbageCollection: BenchmarkGarbageCollectionPolicy;
    readonly host: BenchmarkHostPolicy;
    readonly testFamily: 'benchmark';
    readonly files: ProfileFiles;
    readonly execution: BenchmarkExecution;
    readonly reporters: ReadonlyArray<Reporter> | null;
    readonly attachments: AttachmentLimits;
    readonly processUsage: ProcessUsagePolicy;
    readonly timeouts: TimeoutPolicy;
    readonly runRecords: RunRecordProfilePolicy;
    readonly timings: TimingProfilePolicy;
};

type AttachmentLimits = {
    readonly maxInlineBytes: number;
    readonly maxArtifactBytes: number;
    readonly maxScopeBytes: number;
    readonly maxScopeAttachments: number;
    readonly maxTranscriptBodyBytes: number;
};

type FailureArtifactPolicy = {
    readonly capturedOutputBytes: number;
    readonly debugRecordingBytes: number;
    readonly serialization: {
        readonly depth: number;
        readonly visitedNodes: number;
        readonly objectEntries: number;
        readonly arrayEntries: number;
        readonly stringBytes: number;
        readonly operandBytes: number;
    };
    readonly rendering: {
        readonly capturedOutputBytes: number;
        readonly diffLines: number;
        readonly valueBytes: number;
    };
};

type ProfileFiles = {
    readonly include: NonEmptyReadonlyArray<string>;
    readonly exclude: ReadonlyArray<string>;
    readonly sets?: never;
} | {
    readonly include?: never;
    readonly exclude?: never;
    readonly sets: Readonly<Record<string, ProfileFileSet>>;
};

type ProfileFileSet = {
    readonly include: NonEmptyReadonlyArray<string>;
    readonly exclude: ReadonlyArray<string>;
};

type MicrotestExecutionConfig = {
    readonly maxConcurrency: MaxConcurrency;
    readonly processModel: 'in-process' | 'supervised-process';
    readonly scheduling: 'serial' | 'concurrent';
};

type IntegrationExecutionConfig =
    SupervisedIntegrationExecutionConfig |
    WorkerPoolIntegrationExecutionConfig;

type SupervisedIntegrationExecutionConfig = {
    readonly maxConcurrency: MaxConcurrency;
    readonly processModel: 'supervised-process';
    readonly scheduling: 'serial' | 'concurrent';
};

type WorkerPoolIntegrationExecutionConfig = {
    readonly hostProcess: HostProcess;
    readonly maxConcurrency: MaxConcurrency;
    readonly maxWorkers: number | null;
    readonly processModel: 'worker-pool';
    readonly scheduling: 'serial' | 'concurrent';
    readonly workerLifecycle: 'reuse' | 'fresh-worker-per-unit';
    readonly workDistribution: WorkDistribution;
    readonly assignmentPolicy: WorkerPoolAssignmentPolicy;
    readonly dispatchPolicy: WorkerPoolDispatchPolicy;
    readonly hedging: WorkerPoolHedgingPolicy;
};

type MaxConcurrency = number | 'unlimited';

type WorkerPoolHedgingPolicy =
    { readonly mode: 'off'; } |
    {
        readonly durationMultiplier: number;
        readonly minimumDelayMilliseconds: number;
        readonly mode: 'on';
    };

type WorkerPoolAssignmentPolicy =
    'stable' |
    'case-count-balanced' |
    'duration-history-balanced';

type WorkerPoolDispatchPolicy =
    'static-assignment' |
    'dynamic-lease';

type HostProcess = { readonly kind: 'direct'; } | {
    readonly kind: 'child';
    readonly nodeArguments: ReadonlyArray<string>;
};

type WorkDistribution =
    { readonly mode: 'file'; } |
    { readonly mode: 'case'; } |
    {
        readonly mode: 'group';
        readonly groups: NonEmptyReadonlyArray<WorkGroup>;
        readonly unmatched: 'reject' | 'file';
    };

type WorkGroup = {
    readonly name: string;
    readonly fileSets: NonEmptyReadonlyArray<string>;
    readonly granularity: 'group' | 'file' | 'case';
    readonly scheduling: 'profile-default' | 'serial' | 'concurrent';
    readonly order: 'profile-default' | 'plan' | 'lexical' | 'seeded';
    readonly workerLifecycle: 'profile-default' | 'reuse' | 'fresh-worker-per-unit';
};

type ProcessUsagePolicy = {
    readonly measure: boolean;
    readonly budgets: ProcessBudgets;
    readonly samplingIntervalMilliseconds: number;
};

type TimeoutPolicy = {
    readonly softMilliseconds: number;
    readonly hardMilliseconds: number;
};

type MicrotestCoveragePolicy = {
    readonly outputs?: ReadonlyArray<'html' | 'json' | 'lcov' | 'text' | 'v8'>;
    readonly sources?:
        { readonly mode: 'loaded'; readonly exclude?: ReadonlyArray<string>; } |
        {
            readonly mode: 'all';
            readonly include: NonEmptyReadonlyArray<string>;
            readonly exclude?: ReadonlyArray<string>;
        };
    readonly thresholds?: CoverageThresholds;
    readonly outputDir?: string;
};

type CoverageThresholds = {
    readonly branches?: number;
    readonly functions?: number;
    readonly lines?: number;
};

type ConfigLoadRequest = {
    readonly cwd: string;
    readonly configPath: string | null;
};

type LoadedConfig = NormalizedConfig & { readonly configPath: string | null; };

declare function defineConfig(config: Config): Config;
declare function normalizeConfig(config: Config): NormalizedConfig;
declare function loadConfig(request: ConfigLoadRequest): Promise<LoadedConfig>;

type RunStringFilterField =
    'file' |
    'owner' |
    'params' |
    'suite' |
    'tag' |
    'title' |
    'workload';

type RunFilter =
    { readonly id: WorkId; readonly kind: 'work-id'; } |
    { readonly filters: NonEmptyReadonlyArray<RunFilter>; readonly kind: 'all'; } |
    { readonly filters: NonEmptyReadonlyArray<RunFilter>; readonly kind: 'any'; } |
    { readonly filter: RunFilter; readonly kind: 'not'; } |
    { readonly id: CaseId; readonly kind: 'case-id'; } |
    { readonly kind: 'family-variant'; readonly variant: WorkId['familyVariant']; } |
    { readonly field: RunStringFilterField; readonly kind: 'equals'; readonly value: string; } |
    { readonly field: RunStringFilterField; readonly kind: 'contains'; readonly value: string; } |
    { readonly field: RunStringFilterField; readonly kind: 'glob'; readonly pattern: string; } |
    { readonly kind: 'runtime'; readonly runtime: string; } |
    {
        readonly kind: 'runtime-variant';
        readonly runtime: string;
        readonly variantId: string;
    } |
    {
        readonly dimension: string;
        readonly kind: 'runtime-dimension';
        readonly runtime: string;
        readonly value: string;
    } |
    {
        readonly kind: 'runtime-scenario';
        readonly runtime: string;
        readonly scenario: string;
        readonly value: string;
    };

declare function runtime(name: string): RunFilter;
declare function runtimeVariant(name: string, variantId: string): RunFilter;
declare function runtimeDimension(name: string, dimensionName: string, value: string): RunFilter;
declare function workload(name: string): RunFilter;
declare function runtimeScenario(runtime: string, scenario: string, value: string): RunFilter;

type RunSelection =
    { readonly kind: 'all'; } |
    { readonly kind: 'none'; } |
    { readonly filter: RunFilter; readonly kind: 'filter'; };

type RunRequest = {
    readonly diagnosticVolume: 'bounded' | 'unbounded';
    readonly lastFailed: boolean;
    readonly paths: ReadonlyArray<string>;
    readonly selection: RunSelection;
    readonly shard: { readonly index: number; readonly total: number; };
    readonly profile: ProfileName;
    readonly coverage: boolean;
    readonly execution: RunExecutionRequest;
    readonly baselineUpdateMode: 'none' | 'update' | 'apply' | 'bootstrap' | 'diff';
    readonly capture: 'buffered' | 'live';
    readonly measureProcessUsage: boolean | null;
    readonly processBudgetOverrides: ProcessBudgetOverrides | null;
    readonly processUsageSamplingIntervalMilliseconds: number | null;
    readonly timingCollection: TimingCollectionOverride;
    readonly record: boolean;
    readonly recordForMerge: boolean;
    readonly seed: { readonly value: bigint | null; };
    readonly order: 'plan' | 'seeded' | 'lexical';
    readonly verbose: boolean;
    readonly workers: number | null;
    readonly debug: RunDebugRequest;
};

type RunExecutionRequest =
    { readonly mode: 'profile-default'; } |
    { readonly mode: 'serial'; };

type RunEngineSelection =
    { readonly kind: 'default'; } |
    { readonly kind: 'instance'; readonly engine: Engine; } |
    {
        readonly kind: 'module';
        readonly moduleUrl: string;
        readonly exportName: string;
        readonly exportKind: 'value' | 'getter';
    };

type RunCommand = {
    readonly config: NormalizedConfig;
    readonly cwd: string;
    readonly engine: RunEngineSelection;
    readonly request: RunRequest;
};

type RunPolicySource =
    { readonly kind: 'memory'; } |
    {
        readonly kind: 'config-file';
        readonly request: ConfigLoadRequest;
        readonly resolvedPath: string | null;
    };

type FileModuleBoundary = {
    readonly projectRoot: string;
    readonly sharedRoots: readonly string[];
};

type FrozenMicrotestPolicy = {
    readonly moduleBoundary: FileModuleBoundary | null;
    readonly source: RunPolicySource;
    readonly cwd: string;
    readonly projectRoot: string;
    readonly files: NonEmptyReadonlyArray<{
        readonly file: string;
        readonly fileSet: string | null;
        readonly href: string;
        readonly path: string;
    }>;
    readonly loader: LoaderConfig;
    readonly profile: Omit<MicrotestProfileConfig, 'reporters'>;
    readonly request: Omit<RunRequest, 'seed'>;
    readonly engine: Exclude<RunEngineSelection, { readonly kind: 'instance'; }>;
    readonly runtimeStateDir: NormalizedConfig['runtimeStateDir'];
    readonly storageProjectRoot?: string | undefined;
};

type FreezePolicyInput = {
    readonly moduleBoundary: FileModuleBoundary | null;
    readonly command: RunCommand;
    readonly source: RunPolicySource;
};

type ConfiguredRunCommand = {
    readonly kind: 'configured';
    readonly command: RunCommand;
    readonly source: RunPolicySource;
};

type FrozenRunCommand = {
    readonly kind: 'frozen-policy';
    readonly policy: FrozenMicrotestPolicy;
    readonly invocation: { readonly seed: RunSeed; readonly selection: RunSelection; };
    readonly reporting: Pick<NormalizedConfig, 'outputRenderer' | 'reporters'>;
};

declare function freezePolicy(input: FreezePolicyInput): Promise<FrozenMicrotestPolicy>;
declare function parseFrozenMicrotestPolicy(value: unknown): FrozenMicrotestPolicy;
declare function parseRunSelection(value: unknown): RunSelection;
declare function parseRunResult(value: unknown): RunResult;
declare function parseRunnerError(value: unknown): RunnerError;
declare function createRandomRunSeed(): bigint;
declare function withFileModuleBoundary<Result>(
    boundary: FileModuleBoundary | null,
    operation: () => Promise<Result>
): Promise<Result>;

type MergeResultsInput =
    { readonly kind: 'path'; readonly path: string; } |
    { readonly kind: 'file'; readonly path: string; } |
    { readonly kind: 'directory'; readonly path: string; };

type MergeResultsCommand = {
    readonly config: NormalizedConfig;
    readonly cwd: string;
    readonly inputs: NonEmptyReadonlyArray<MergeResultsInput>;
};

declare function resolveRun(command: ConfiguredRunCommand | FrozenRunCommand | RunCommand): Promise<ResolvedRun>;
declare function run(command: ConfiguredRunCommand | FrozenRunCommand | RunCommand): Promise<RunResult>;
type RunInvocationOptions = RunInvocationTimingOptions & {
    readonly signal: AbortSignal | null;
};

declare function run(
    command: ConfiguredRunCommand | FrozenRunCommand | RunCommand,
    options: RunInvocationOptions
): Promise<RunResult>;
declare function mergeResults(command: MergeResultsCommand): Promise<MergedRunRecord>;

type TestPlanSuitePathEntry = {
    readonly title: string;
    readonly definitionLocations: NonEmptyReadonlyArray<SourceLocation>;
};

type TestPlanCase = {
    readonly id: CaseId;
    readonly suitePath: ReadonlyArray<TestPlanSuitePathEntry>;
    readonly annotations: TestAnnotations;
    readonly controls: TestControls;
    readonly testFamily: TestFamilyId | null;
    readonly definitionLocations: NonEmptyReadonlyArray<SourceLocation>;
    readonly body: TestBody;
    readonly resourceAttachments: TestBodyResourceAttachments;
};

type TestPlan = {
    readonly defined: number;
    readonly discoveredCases: NonEmptyReadonlyArray<TestPlanCase>;
    readonly cases: NonEmptyReadonlyArray<TestPlanCase>;
    readonly orphans: ReadonlyArray<{
        file: string | null;
        title: string;
        kind: 'test' | 'suite' | 'table';
        definitionLocations: NonEmptyReadonlyArray<SourceLocation>;
    }>;
    readonly root: { readonly title: string; readonly annotations: TestAnnotations; readonly controls: TestControls; };
};

type RunExecutionBaseFacts = {
    readonly benchmarkGarbageCollection: BenchmarkGarbageCollectionPolicy | null;
    readonly baselineUpdateMode: 'none' | 'update' | 'apply' | 'bootstrap' | 'diff';
    readonly capture: 'buffered' | 'live';
    readonly debug: RunDebugRequest;
    readonly debuggedCases: readonly WorkId[];
    readonly maxConcurrency: MaxConcurrency;
    readonly order: 'plan' | 'seeded' | 'lexical';
    readonly placementPlan: PlacementPlan | null;
    readonly profile: ProfileName;
    readonly processUsagePolicy: ProcessUsagePolicy;
    readonly retries: IntegrationRetryPolicy | null;
    readonly runRecords: RunRecordPersistenceFacts;
    readonly scheduling: 'serial' | 'concurrent';
    readonly testFamily: TestFamilyId;
    readonly timingCollection: TimingCollectionMode;
    readonly timeoutPolicy: TimeoutPolicy;
    readonly verbose: boolean;
};

type RunRecordPersistenceReason =
    'profile' |
    'request' |
    'debug' |
    'coverage' |
    'last-failed' |
    'merge' |
    'artifact';

type RunRecordPersistenceFacts = {
    readonly persist: boolean;
    readonly reasons: ReadonlyArray<RunRecordPersistenceReason>;
};

type RunWorkerPoolExecutionFacts = RunExecutionBaseFacts & {
    readonly assignmentPolicy: WorkerPoolAssignmentPolicy;
    readonly dispatchPolicy: WorkerPoolDispatchPolicy;
    readonly hedging: WorkerPoolHedgingPolicy;
    readonly hostProcess: HostProcessFacts;
    readonly processModel: 'worker-pool';
    readonly workerCount: RunWorkerCountFacts;
    readonly workerLifecycle: 'reuse' | 'fresh-worker-per-unit';
};

type RunWorkerCountFacts = {
    readonly hostMaximum: number;
    readonly profileMaximum: number | null;
    readonly requested: number | null;
    readonly resolved: number;
};

type HostProcessFacts = { readonly kind: 'direct'; } | {
    readonly kind: 'child';
    readonly nodeArguments: ReadonlyArray<string>;
    readonly reasons: NonEmptyReadonlyArray<
        'benchmark-isolation' |
        'debugging' |
        'forced-garbage-collection' |
        'host-isolation' |
        'node-arguments' |
        'profiling'
    >;
};

type RunSingleProcessExecutionFacts = RunExecutionBaseFacts & {
    readonly processModel: 'in-process' | 'supervised-process';
};

type RunExecutionFacts = RunSingleProcessExecutionFacts | RunWorkerPoolExecutionFacts;

type RunFacts = {
    readonly diagnosticVolume: 'bounded' | 'unbounded';
    readonly family: import('@overkill-dev/engine').FamilyRunFacts;
    readonly benchmarkHost: BenchmarkHostAssessment | null;
    readonly benchmarkPlacement: BenchmarkPlacementFacts | null;
    readonly cases: ReadonlyArray<RunCaseFacts>;
    readonly coveragePolicy: MicrotestCoveragePolicy | null;
    readonly durationHistory: DurationHistoryInput | null;
    readonly environment: {
        readonly node: { readonly arch: string; readonly platform: string; readonly version: string; };
        readonly projectRoot: string;
        readonly runtimeStateDir: string;
    };
    readonly execution: RunExecutionFacts;
    readonly loader: { readonly stripMode: 'strip-only'; readonly sourceMaps: boolean; };
    readonly reproducibility: {
        readonly seed: string;
        readonly shard: { readonly index: number; readonly total: number; };
        readonly selectedIdentities: readonly WorkId[] | null;
        readonly shardHashAlgorithm: 'xxh3-64-canonical-json-v1';
    };
};

type DurationHistoryInput = {
    readonly generatedAt: string;
    readonly samples: ReadonlyArray<DurationHistorySample>;
    readonly source: 'runtime-state-index';
};

type DurationHistorySample = {
    readonly durationMicroseconds: number;
    readonly observations: ReadonlyArray<DurationHistoryObservation>;
    readonly observedAt: string;
    readonly sampleCount: number;
    readonly work: WorkId;
};

type DurationHistoryObservation = {
    readonly durationMicroseconds: number;
    readonly metadata: DurationHistoryObservationMetadata;
    readonly observedAt: string;
};

type DurationHistoryObservationMetadata = {
    readonly processModel: ProcessModel;
    readonly profile: string;
    readonly scheduling: Scheduling;
    readonly testFamily: TestFamilyId;
    readonly workerLifecycle: WorkerLifecycle | null;
};

type RunCaseFacts = {
    readonly annotations: SerializedValue;
    readonly controls: SerializedValue;
    readonly fileSet: string | null;
    readonly id: CaseId;
};

type WorkUnit = {
    readonly id: WorkUnitId;
    readonly work: NonEmptyReadonlyArray<WorkId>;
    readonly group: string | null;
    readonly order: 'plan' | 'lexical' | 'seeded';
    readonly resourceConstraints: WorkUnitResourceConstraints;
    readonly scheduling: 'serial' | 'concurrent';
    readonly workerLifecycle: 'reuse' | 'fresh-worker-per-unit';
};

type WorkUnitResourceConstraints = {
    readonly affinityKeys: ReadonlyArray<string>;
    readonly capacityWeight: number;
    readonly faultDomains: ReadonlyArray<string>;
    readonly serialKeys: ReadonlyArray<string>;
    readonly singleWorkerKeys: ReadonlyArray<string>;
};

type DynamicWorkUnitId = {
    readonly child: string; // stable key derived from the child WorkId
    readonly parent: WorkUnitId;
};

type TraceWorkUnitId = WorkUnitId | DynamicWorkUnitId;

type PlacementPlan = {
    readonly units: ReadonlyArray<WorkUnit>;
    readonly lanes: ReadonlyArray<PlacementLane>;
    readonly assignments: ReadonlyArray<PlacementAssignment>;
    readonly resourceOwnership: ResourceOwnershipPlan;
};

type ResourceOwnershipPlan = {
    readonly owners: ReadonlyArray<{
        readonly boundaryKey: string;
        readonly resourceName: string;
        readonly scope: 'per-run' | 'per-file' | 'per-suite';
        readonly work: readonly [WorkId, ...WorkId[]];
        readonly placement:
            { readonly id: 'resource-owner'; readonly kind: 'infrastructure-worker'; } |
            { readonly kind: 'executor-lane'; readonly lane: string; } |
            { readonly kind: 'work-unit'; readonly unit: WorkUnitId; };
    }>;
};

type PlacementLane = {
    readonly id: string;
    readonly executor: ExecutorDescriptor;
};

type ExecutorDescriptor = {
    readonly id: string;
    readonly kind: 'local-process' | 'local-worker' | 'browser' | 'remote';
    readonly capacity: number;
    readonly capabilities: ReadonlyArray<string>;
};

type PlacementAssignment = {
    readonly unit: WorkUnitId;
    readonly lane: string;
};

type PlacementTrace = {
    readonly entries: ReadonlyArray<PlacementTraceEntry>;
};

type WarmLaneAffinityKeyKind = 'file' | 'directory' | 'affinity' | 'runtime-workload';

type PlacementAttemptId = string;
type PlacementWorkerId = string;
type PlacementAttemptReason =
    { readonly kind: 'initial'; } |
    { readonly kind: 'recovery'; readonly previousAttempt: PlacementAttemptId; } |
    { readonly kind: 'hedge'; readonly primaryAttempt: PlacementAttemptId; };
type PlacementAttemptInterruptionCause =
    'hard-timeout' |
    'hedge-cancelled' |
    'host-failure' |
    'run-stopped' |
    'runtime-policy' |
    'worker-crash';
type PlacementRecoveryDecision =
    { readonly kind: 'retry'; readonly retryWork: NonEmptyReadonlyArray<WorkId>; } |
    { readonly kind: 'abandon'; readonly abandonedWork: NonEmptyReadonlyArray<WorkId>; } |
    {
        readonly kind: 'partial';
        readonly retryWork: NonEmptyReadonlyArray<WorkId>;
        readonly abandonedWork: NonEmptyReadonlyArray<WorkId>;
    };

type PlacementTraceEntry =
    {
        readonly attempt: PlacementAttemptId;
        readonly kind: 'attempt-assigned';
        readonly unit: TraceWorkUnitId;
        readonly lane: string;
        readonly work: NonEmptyReadonlyArray<WorkId>;
        readonly reason: PlacementAttemptReason;
    } |
    { readonly attempt: PlacementAttemptId; readonly kind: 'attempt-started'; readonly workerId: PlacementWorkerId; } |
    {
        readonly attempt: PlacementAttemptId;
        readonly kind: 'attempt-completed';
        readonly durationMicroseconds: number;
    } |
    {
        readonly attempt: PlacementAttemptId;
        readonly cause: PlacementAttemptInterruptionCause;
        readonly kind: 'attempt-interrupted';
    } |
    {
        readonly attempt: PlacementAttemptId;
        readonly cause: PlacementAttemptInterruptionCause;
        readonly decision: PlacementRecoveryDecision;
        readonly kind: 'recovery-decided';
    } |
    {
        readonly activeAttempt: PlacementAttemptId | null;
        readonly kind: 'worker-crashed';
        readonly lane: string;
        readonly workerId: PlacementWorkerId | null;
    } |
    {
        readonly children: NonEmptyReadonlyArray<DynamicWorkUnitId>;
        readonly kind: 'unit-split';
        readonly parent: WorkUnitId;
    } |
    {
        readonly envelopeId: string;
        readonly kind: 'batch-started';
        readonly lane: string;
        readonly attempts: NonEmptyReadonlyArray<PlacementAttemptId>;
    } |
    {
        readonly envelopeId: string;
        readonly kind: 'batch-completed';
        readonly lane: string;
        readonly attempts: NonEmptyReadonlyArray<PlacementAttemptId>;
    } |
    {
        readonly kind: 'warm-lane-affinity-selected';
        readonly lane: string;
        readonly selectedUnit: TraceWorkUnitId;
        readonly baselineUnit: TraceWorkUnitId;
        readonly candidateUnits: NonEmptyReadonlyArray<TraceWorkUnitId>;
        readonly matchedWarmKeys: NonEmptyReadonlyArray<WarmLaneAffinityKeyKind>;
        readonly score: number;
    } |
    {
        readonly authoritativeAttempt: PlacementAttemptId;
        readonly discardedAttempt: PlacementAttemptId;
        readonly kind: 'hedge-resolved';
        readonly outcome: 'cancelled' | 'matched';
    } |
    {
        readonly authoritativeAttempt: PlacementAttemptId;
        readonly conflictingAttempt: PlacementAttemptId;
        readonly kind: 'hedge-conflict';
    };

type CollectedRunCase = {
    readonly skipReason: string | null;
    readonly annotations: SerializedValue;
    readonly controls: SerializedValue;
    readonly definitionLocations: NonEmptyReadonlyArray<SourceLocation>;
    readonly params: string | null;
    readonly resourceAttachments: TestBodyResourceAttachments;
    readonly suitePath: ReadonlyArray<TestPlanSuitePathEntry>;
    readonly testFamily: TestFamilyId | null;
    readonly title: string;
};

type CollectedRunFile = {
    readonly file: string;
    readonly cases: ReadonlyArray<CollectedRunCase>;
};

type CollectedRunPlan = {
    readonly root: { readonly title: string; readonly annotations: TestAnnotations; readonly controls: TestControls; };
    readonly defined: number;
    readonly files: ReadonlyArray<CollectedRunFile>;
    readonly orphans: ReadonlyArray<OrphanedNode>;
};

type ResolvedRunPlan =
    { readonly kind: 'local'; readonly testPlan: TestPlan; } |
    { readonly kind: 'supervised'; readonly collectedPlan: CollectedRunPlan; };

type ResolvedRun = {
    readonly request: RunRequest;
    readonly config: NormalizedConfig;
    readonly cwd: string;
    readonly engine: RunEngineSelection;
    readonly facts: RunFacts;
    readonly plan: ResolvedRunPlan;
    readonly collectionRunnerErrors: ReadonlyArray<RunnerError>;
    readonly reporters: ReadonlyArray<Reporter>;
};

type InitializedRun = {
    readonly collect: () => Promise<CollectedRun>;
};

type CollectedRunInvocation = {
    readonly selection: RunSelection;
};

type RunExecutionLifecycle = {
    readonly select: (plan: CollectedRunPlan) => Promise<RunSelection>;
    readonly beforeCases: () => Promise<void>;
    readonly enterCase: (work: WorkId) => Promise<void>;
    readonly completeCase: (result: PerTestResult, errors: ReadonlyArray<RunnerError>) => Promise<'continue' | 'stop'>;
    readonly snapshot: () => JsonValue;
    readonly dispose: () => Promise<void>;
};

type RunExecutionLifecycleFactory = (data: JsonValue) => Promise<RunExecutionLifecycle>;

type RunExecutionSessionOptions = {
    readonly command: FrozenRunCommand;
    readonly lifecycle: { readonly moduleUrl: string; readonly exportName: string; };
    readonly environment: 'profile-default' | 'fresh-invocation';
};

type RunExecutionInvocation = {
    readonly data: JsonValue;
    readonly timeoutMilliseconds: number;
    readonly signal: AbortSignal | null;
};

type RunExecutionFailure =
    {
        readonly name: string;
        readonly message: string;
        readonly cause: unknown;
        readonly stack: string | null;
    } &
    (
        { readonly kind: 'config-error'; } |
        { readonly kind: 'error'; } |
        {
            readonly kind: 'resolution-error';
            readonly code: 'invalid-request' | 'no-tests-collected' | 'unsupported-request';
        } |
        { readonly kind: 'collection-error'; readonly errors: NonEmptyReadonlyArray<RunnerError>; }
    );

type RunExecutionReply =
    {
        readonly kind: 'result';
        readonly result: RunResult;
        readonly data: JsonValue;
        readonly deadlineExceeded: boolean;
    } |
    {
        readonly kind: 'failure';
        readonly failure: RunExecutionFailure;
        readonly artifacts: ReadonlyArray<RunArtifact>;
        readonly data: JsonValue;
    } |
    { readonly kind: 'timeout'; readonly artifacts: ReadonlyArray<RunArtifact>; readonly data: JsonValue; };

type RunExecutionSession = {
    readonly environmentLifetime: 'reused' | 'fresh';
    readonly run: (invocation: RunExecutionInvocation) => Promise<RunExecutionReply>;
    readonly dispose: () => Promise<void>;
};

type ReplayContext = {
    readonly cwd: string;
    readonly config: NormalizedConfig;
    readonly signal: Readonly<AbortSignal> | null;
};
type ReplayRunCommand = ReplayContext & {
    readonly diagnosticVolume: 'bounded' | 'unbounded' | null;
    readonly runId: string;
};
type ReplayWitnessInput = ReplayContext & {
    readonly diagnosticVolume: 'bounded' | 'unbounded';
    readonly path: string;
    readonly profile: string;
};

declare const orchestrator: {
    readonly replay: (command: ReplayRunCommand) => Promise<RunnerResult>;
    readonly replayWithReporterDelivery: (command: ReplayRunCommand) => Promise<RunReporterDeliveryResult>;
    readonly replayWitness: (command: ReplayWitnessInput) => Promise<RunnerResult>;
    readonly replayWitnessWithReporterDelivery: (command: ReplayWitnessInput) => Promise<RunReporterDeliveryResult>;
    readonly createExecutionSession: (options: RunExecutionSessionOptions) => RunExecutionSession;
};

type RunnerResult = RunResult & {
    readonly maintenanceDiagnostics: readonly string[];
};

type CollectedRun = {
    readonly facts: RunFacts;
    readonly plan: CollectedRunPlan;
    readonly run: (invocation: CollectedRunInvocation) => Promise<RunnerResult>;
    readonly runWithReporterDelivery: (invocation: CollectedRunInvocation) => Promise<RunReporterDeliveryResult>;
};

type ResourceVersions = {
    readonly resource: string;
    readonly components: ReadonlyArray<{ readonly name: string; readonly version: string | null; }>;
};

type RunRecordLineage = {
    readonly id: string;
    readonly path: string;
};

type RunRecordStatus = 'started' | 'completed' | 'interrupted';

type RunOrigin = {
    readonly project: string;
    readonly checkout: string;
    readonly cwd: string;
    readonly projectRoot: string;
    readonly worktree: string;
    readonly branch: string | null;
    readonly revision: string | null;
};

type HistoryScope = 'checkout' | 'project';

type RunInspectionQuery = import('@overkill-dev/run').RunInspectionQuery;
type CompletionReceipt = import('@overkill-dev/run').CompletionReceipt;
type RunInspectionEntry = import('@overkill-dev/run').RunInspectionEntry;
type RunInspectionSection = import('@overkill-dev/run').RunInspectionSection;
type RunInspectionEvidenceState = import('@overkill-dev/run').RunInspectionEvidenceState;

type RunRecordRequest = Omit<RunRequest, 'seed'> & {
    readonly seed: { readonly value: string; };
};

type RunRecordCoverage = {
    readonly directory: string;
    readonly policy: MicrotestCoveragePolicy;
    readonly rawDataDirectory: string;
};

type InspectRunRequest = import('@overkill-dev/run').InspectRunRequest;
type RunInspection = import('@overkill-dev/run').RunInspection;
type RunInspectionArtifact = import('@overkill-dev/run').RunInspectionArtifact;

declare function inspectRun(request: InspectRunRequest): Promise<RunInspection>;

type HistoryScope = import('@overkill-dev/run').HistoryScope;
type InspectCaseHistoryRequest = import('@overkill-dev/run').InspectCaseHistoryRequest;
type CaseHistoryInspection = import('@overkill-dev/run').CaseHistoryInspection;
type CaseHistoryObservation = import('@overkill-dev/run').CaseHistoryObservation;

declare function inspectCaseHistory(request: InspectCaseHistoryRequest): Promise<CaseHistoryInspection>;

type CompareRunsRequest = import('@overkill-dev/run').CompareRunsRequest;
type RunComparison = import('@overkill-dev/run').RunComparison;
type RunConditionDifference = import('@overkill-dev/run').RunConditionDifference;

declare function compareRuns(request: CompareRunsRequest): Promise<RunComparison>;

type RunRecordResult = import('@overkill-dev/run').RunRecordResult;
type SerializedRunDiagnostics = import('@overkill-dev/run').SerializedRunDiagnostics;

declare function serializeRunDiagnostics(
    diagnostics: Pick<RunResult, 'artifacts' | 'perTest' | 'runnerErrors'>
): SerializedRunDiagnostics;
declare function parseSerializedRunDiagnostics(value: unknown): SerializedRunDiagnostics;

type FileStore = import('@overkill-dev/run').FileStore;
declare function createNodeFileStore(): FileStore;

// Current run envelopes use version 3. Historical inspection also supports versions 1 and 2.
type SingleRunRecord = {
    readonly origin: RunOrigin;
    readonly id: string; // ULID
    readonly kind: 'single';
    readonly version: 3;
    readonly replayPlan: CollectedRunPlan | null;
    readonly replayProfile: unknown;
    readonly replayWitness: WitnessFile | null;
    readonly cwd: string;
    readonly request: RunRecordRequest;
    readonly engine: RunExecutionFacts['engine'];
    readonly environment: RunFacts['environment'];
    readonly execution: TestProfileConfig['execution'];
    readonly loader: RunFacts['loader'];
    readonly coverage: RunRecordCoverage | null;
    readonly status: RunRecordStatus;
    readonly seed: string;
    readonly facts: RunFacts | null;
    readonly identities: ReadonlyArray<WorkId>;
    readonly placementTrace: PlacementTrace | null;
    readonly versions: { engine: string | null; node: string; packages: Readonly<Record<string, string>>; };
    readonly startedAt: string; // ISO 8601
    readonly result: RunRecordResult | null;
};

type MergedRunRecord = {
    readonly origins: NonEmptyReadonlyArray<RunOrigin>;
    readonly id: string; // ULID
    readonly kind: 'merged';
    readonly version: 3;
    readonly status: 'started' | 'completed' | 'interrupted';
    readonly facts: RunFacts;
    readonly identities: ReadonlyArray<WorkId>;
    readonly lineage: NonEmptyReadonlyArray<RunRecordLineage>;
    readonly versions: { engine: string | null; packages: Readonly<Record<string, string>>; };
    readonly startedAt: string; // ISO 8601
    readonly result: RunRecordResult;
};

type RunRecord = SingleRunRecord | MergedRunRecord;

type HistoryRunStatus =
    'passed' |
    'failed' |
    'runner-error' |
    'interrupted' |
    'inconclusive';

type HistoryReplayAvailability =
    'available' |
    'available-interrupted' |
    'pruned' |
    'unavailable';

type HistoryRunSummary = {
    readonly origins: NonEmptyReadonlyArray<RunOrigin>;
    readonly id: string;
    readonly startedAt: string;
    readonly profile: ProfileName;
    readonly testFamily: TestFamilyId;
    readonly status: HistoryRunStatus;
    readonly durationMicroseconds: number | null;
    readonly replay: HistoryReplayAvailability;
};

type CompactCaseHistory = {
    readonly checkout: string | null;
    readonly id: CaseId;
    readonly lastRunId: string;
    readonly lastOutcome: TestVerdict;
    readonly lastFailedRunId: string | null;
    readonly observations: ReadonlyArray<CompactOutcomeObservation>;
    readonly counters: CompactOutcomeCounters;
};

type CompactWorkHistory = {
    readonly checkout: string | null;
    readonly id: WorkId;
    readonly lastRunId: string;
    readonly durationMicroseconds: ReadonlyArray<number>;
    readonly counters: CompactOutcomeCounters;
};

type CompactOutcomeObservation = {
    readonly runId: string;
    readonly verdict: TestVerdict;
    readonly observedAt: string;
};

type CompactOutcomeCounters = {
    readonly passed: number;
    readonly failed: number;
    readonly skipped: number;
    readonly inconclusive: number;
    readonly processExhausted: number;
};

type RunResult = {
    readonly resourceChecks: ReadonlyArray<ResourceCheckSnapshot>;
    readonly resourceVersions: ReadonlyArray<ResourceVersions>;
    readonly planStatus: 'planned' | 'empty-selection' | 'empty-shard';
    readonly summary: {
        discovered: number;
        planned: number;
        defined: number; // TestNodes constructed during collection; orphaned = orphans.length
        passed: number;
        failed: number;
        skipped: number;
        inconclusive: number;
        processExhausted: number;
    };
    readonly perTest: ReadonlyArray<PerTestResult>;
    readonly bySuite: Record<string, { discovered: number; planned: number; executed: number; }>;
    readonly orphans: ReadonlyArray<{ file: string | null; name: string; kind: 'test' | 'suite' | 'table'; }>;
    readonly runnerErrors: ReadonlyArray<RunnerError>;
    readonly artifacts: ReadonlyArray<ArtifactId | CapturedOutputArtifact | CoverageArtifact>;
    readonly processUsage: RunProcessUsage | null;
    readonly leakDiagnostics: LeakDiagnostics;
    readonly timings: RunTimings;
};

type LeakCheck =
    { readonly kind: 'observed'; } |
    { readonly kind: 'unavailable'; readonly reason: string; };

type LeakDiagnostics = {
    readonly activeResources: LeakCheck;
    readonly promises: LeakCheck;
};

type RunTimings = {
    readonly summary: RunTimingSummary;
    readonly precise: RunPreciseTimingReport | null;
};

type RunTimingSummary = {
    readonly totalWallTimeMicroseconds: number;
    readonly testExecutionWallTimeMicroseconds: number;
    readonly runnerOverheadWallTimeMicroseconds: number;
};

type RunPreciseTimingReport = {
    readonly spans: ReadonlyArray<RunTimingSpan>;
    readonly aggregates: ReadonlyArray<RunTimingAggregate>;
    readonly overhead: TimingCollectionOverhead;
    readonly observationWindow: RunTimingObservationWindow;
    readonly ambientNoise: AmbientNoiseEstimate;
    readonly truncated: boolean;
    readonly droppedSpanCount: number;
    readonly spanLimit: number;
    readonly slowestSpans: ReadonlyArray<RunTimingSpan>;
    readonly slowestSpanLimit: number;
};

type RunTimingSpan = {
    readonly kind: RunTimingSpanKind;
    readonly label: string | null;
    readonly startOffsetMicroseconds: number | null;
    readonly startTimeUnixMicroseconds: number;
    readonly durationMicroseconds: number;
    readonly processId: string | null;
    readonly workerId: string | null;
    readonly resource: { readonly name: string; readonly scope: ResourceScope; } | null;
    readonly status: TimingSpanStatus;
};

type RunTimingObservationWindow = {
    readonly durationMicroseconds: number;
    readonly startTimeUnixMicroseconds: number;
};

// Parent-observed spans use a parent-relative start offset.
// Child-process and worker-local observations use null and expose duration only.

type RunTimingAggregate = {
    readonly kind: RunTimingSpanKind;
    readonly count: number;
    readonly durationMicroseconds: number;
};

type TimingCollectionOverhead = {
    readonly recordingMicroseconds: number;
    readonly aggregationMicroseconds: number;
    readonly serializationMicroseconds: number;
    readonly renderingMicroseconds: number;
};

type AmbientNoiseEstimate = 'low' | 'medium' | 'high' | 'unknown';

type TimingSpanStatus = 'success' | 'failure' | 'cancelled' | 'timeout';

type RunTimingSpanKind =
    'command.parse' |
    'config.load' |
    'config.validate' |
    'profile.resolve' |
    'reporter.resolve' |
    'file.discovery' |
    'collection.import' |
    'collection.resolve' |
    'test-data.propagate' |
    'runtime.expand' |
    'filter.apply' |
    'work-unit.construct' |
    'shard.apply' |
    'order.apply' |
    'resource.lower' |
    'placement.plan' |
    'resolution.freeze' |
    'host.entry-startup' |
    'supervised-process.spawn' |
    'supervised-process.ready' |
    'supervised-process.teardown' |
    'supervised-process.exit' |
    'worker-pool.start' |
    'worker-pool.ready' |
    'worker-pool.shutdown' |
    'worker.create' |
    'worker.ready' |
    'worker.import-startup' |
    'worker.assign-work' |
    'worker.teardown' |
    'resource.acquire' |
    'resource.dispose' |
    'reporter.deliver' |
    'reporter.finish' |
    'cleanup';

type RunnerError = {
    readonly subtype:
        'fixture' |
        'coverage' |
        'crash' |
        'unhandled-rejection' |
        'uncaught-exception' |
        'permission' |
        'runtime-policy' |
        'loader' |
        'merge' |
        'reporter' |
        'attribution-drift' |
        'process-exhaustion';
    readonly attributedTo: CaseId | null; // null when run-level
    readonly attributedToWork: WorkId | null;
    readonly attributedToAttempt: AttemptId | null;
    readonly message: string;
    readonly cause?: unknown;
};

type TestRetryPolicy = { readonly maxAttempts: number; };
type RetryArtifactPolicy = 'first-failure-and-final' | 'last-failure-and-final' | 'all';
type IntegrationRetryPolicy = TestRetryPolicy & { readonly artifacts: RetryArtifactPolicy; };
type PropertyPhase = (readonly [
    'checked-in-corpus',
    'local-cache',
    'examples',
    'automatic-edges',
    'exhaustive',
    'exploration',
    'confirmation',
    'shrinking',
    'witness'
])[number];
type PropertyTrialPosition = { readonly phase: PropertyPhase; readonly index: number; };
type PropertyInvocationSummary = {
    readonly status: (readonly [
        'in-progress',
        'completed',
        'failed',
        'coverage-unmet',
        'generation-exhausted',
        'work-exhausted',
        'execution-error',
        'interrupted'
    ])[number];
    readonly trial: PropertyTrialPosition | null;
    readonly runSeed: string;
    readonly propertySeed: string;
    readonly witnessSeed: string | null;
    readonly seedVersion: 'property-v1';
    readonly accounting: {
        readonly phases: Readonly<Record<PropertyPhase, { readonly executed: number; readonly rejected: number; }>>;
        readonly workConsumed: number;
    };
    readonly coverage: {
        readonly phaseDenominators: Readonly<Record<string, number>>;
        readonly eligibleHits: Readonly<Record<string, number>>;
        readonly denominator: number;
        readonly requirements: readonly { readonly label: string; readonly minimumPercent: number; }[];
        readonly phases: Readonly<Record<string, Readonly<Record<string, number>>>>;
    };
    readonly exhaustive: {
        readonly domainSize: number;
        readonly executed: number;
        readonly traversal: 'complete' | 'incomplete';
    } | null;
};

type PropertyShrinkStatus = (readonly [
    'in-progress',
    'search-exhausted',
    'work-exhausted',
    'non-reproducible',
    'interrupted',
    'execution-error',
    'shrinking-disabled',
    'failure-identity-unavailable',
    'shrink-state-unavailable'
])[number];

type PropertyFailureObservation = {
    readonly capture:
        { readonly kind: 'unavailable'; } |
        { readonly kind: 'encoded'; readonly input: EncodedPropertyInput; } |
        { readonly kind: 'codec-error'; readonly reason: string; };
    readonly trial: PropertyTrialPosition | null;
    readonly input: SerializedValue;
    readonly failure: SerializedValue;
};

type PropertyInvocationDetails = {
    readonly confirmedWitness: PropertyWitnessFile | null;
    readonly shrinkStatus: PropertyShrinkStatus | null;
    readonly summary: PropertyInvocationSummary | null;
    readonly identity: string;
    readonly diagnostics: readonly {
        readonly reason: string;
        readonly observation: PropertyFailureObservation | null;
    }[];
};

type PropertyObservations =
    { readonly original: null; readonly retained: null; } |
    { readonly original: PropertyFailureObservation; readonly retained: PropertyFailureObservation; };
type PropertyInvocationEvidence = PropertyInvocationDetails & PropertyObservations;

type PropertyCaseEvidence = {
    readonly invocations: readonly PropertyInvocationEvidence[];
};

type TestAttemptResult = {
    readonly property: PropertyCaseEvidence | null;
    readonly attempt: AttemptId;
    readonly outcome: TestOutcome | null;
    readonly verdict: TestVerdict;
    readonly durationMicroseconds: number;
};
type PerTestResult = {
    readonly property: PropertyCaseEvidence | null;
    readonly id: CaseId;
    readonly workId: WorkId;
    readonly definitionLocations: NonEmptyReadonlyArray<SourceLocation>;
    readonly outcome: TestOutcome | null;
    readonly verdict: TestVerdict;
    readonly durationMicroseconds: number;
    readonly attempts: NonEmptyReadonlyArray<TestAttemptResult>;
    readonly retried: { readonly attempts: number; readonly finalVerdict: TestVerdict; } | null;
};

type CoverageRunnerErrorCause =
    {
        readonly error: unknown;
        readonly kind: 'coverage-operation';
        readonly phase: 'collect' | 'dispose' | 'report' | 'setup';
    } |
    {
        readonly failures: NonEmptyReadonlyArray<{
            readonly actualPercentage: number;
            readonly metric: 'branches' | 'functions' | 'lines';
            readonly requiredPercentage: number;
        }>;
        readonly kind: 'coverage-threshold';
    };

type PermissionDeniedRunnerErrorCause = {
    readonly boundary:
        'in-process' |
        'supervised-child' |
        'worker-pool-host' |
        'worker-pool-worker' |
        null;
    readonly capability: string | null; // normalized Overkill capability such as `fs-read`
    readonly diagnosticChannel: string | null; // Node diagnostics channel when source is `diagnostic-channel`
    readonly error: {
        readonly code: string | null;
        readonly message: string;
        readonly name: string;
        readonly permission: string | null; // raw Node permission such as `FileSystemRead`
        readonly resource: string | null; // raw Node resource, usually a path or host
        readonly stack: string | null;
    } | null;
    readonly hook: 'uncaughtException' | 'unhandledRejection' | null;
    readonly kind: 'node-permission-denial';
    readonly permission: string | null;
    readonly phase: 'body' | 'collection' | 'load' | 'out-of-test' | 'run' | null;
    readonly resource: string | null;
    readonly source: 'diagnostic-channel' | 'throw';
};

type AsyncLeakRunnerErrorCause =
    {
        readonly capability: 'async-leak';
        readonly leak: 'promise';
        readonly pendingPromiseCount: number;
        readonly phase: 'body';
        readonly strictness: 'observed';
    } |
    {
        readonly capability: 'async-leak';
        readonly leak: 'active-resource';
        readonly phase: 'body' | 'run';
        readonly resourceTypes: readonly string[];
        readonly strictness: 'observed';
    } |
    {
        readonly capability: 'async-leak';
        readonly leak: 'child-process';
        readonly command: string;
        readonly phase: 'body';
        readonly pid: number;
        readonly strictness: 'observed';
        readonly terminated: boolean;
    };

type RuntimePolicyViolation = {
    readonly attribution:
        { readonly kind: 'direct'; readonly case: CaseId; } |
        { readonly kind: 'active-case'; readonly case: CaseId; } |
        { readonly kind: 'unknown'; };
    readonly operation: string;
    readonly policy:
        'console-output-denied' |
        'fs-write-denied' |
        'net-denied' |
        'process-exit-denied' |
        'worker-denied' |
        'child-process-denied';
    readonly source: SourceLocation | null;
};
```

```ts
type ProcessBudgets = {
    readonly javaScriptEngineHeapBytes: number | null;
    readonly residentSetBytes: number | null;
    readonly residentSetGrowthBytesPerSecond: number | null;
    readonly activeResourceCount: number | null;
};

type ProcessBudgetOverrides = ProcessBudgets;

type ProcessUsageSnapshot = {
    readonly capturedAtMicroseconds: number;
    readonly javaScriptEngineHeapBytes: number;
    readonly residentSetBytes: number;
    readonly activeResourceCount: number;
    readonly activeResourceTypes: ReadonlyArray<string>;
};

type RunProcessUsage = {
    readonly start: ProcessUsageSnapshot;
    readonly end: ProcessUsageSnapshot;
    readonly peakJavaScriptEngineHeapBytes: number;
    readonly peakResidentSetBytes: number;
    readonly peakResidentSetGrowthBytesPerSecond: number;
    readonly peakActiveResourceCount: number;
    readonly activeResourceTypes: ReadonlyArray<string>;
    readonly sampleCount: number;
};
```

`Config` is authored project policy with optional fields and schema-derived profile types.
`NormalizedConfig` contains validated defaults and every configured family.
`LoadedConfig` adds file-origin metadata. Commands narrow selected profiles,
preserving the full project registry.

Canonical: [Reproducibility](../architecture/reproducibility.md) for `RunFacts` and `RunRecord`,
[Package Architecture](../architecture/package-architecture.md) for `RunRequest`, `ResolvedRun`, and `TestPlan`,
[Run Timings](../architecture/run-timings.md) for `RunTimings`,
[Failure Artifacts](../authoring/failure-artifacts.md) for `RunnerError`.

`NormalizedConfig.reporters` is the global fallback list. A selected profile's
`reporters` list replaces it for that run when present. `ResolvedRun.reporters`
contains the effective list after that resolution.

## Illustrative Capability-Handle Types

```ts
type AppRuntime = {
    readonly clock: Clock;
    readonly random: Random;
    readonly fs: FileSystem;
    readonly http: HttpClient;
    readonly log: Logger;
};

type Clock = {
    now(): Date;
    monotonic(): bigint;
    sleep(ms: number, signal?: AbortSignal): Promise<void>;
};

type Random = {
    uuid(): string;
    integer(min: number, max: number): number;
    bytes(length: number): Uint8Array;
    pick<T>(xs: ReadonlyArray<T>): T;
    split(): readonly [Random, Random];
};

type Logger = {
    debug(msg: string, fields?: Fields): void;
    info(msg: string, fields?: Fields): void;
    warn(msg: string, fields?: Fields): void;
    error(msg: string, fields?: Fields): void;
};

type Fields = Record<string, unknown>;

type FileSystem = unknown; // placeholder; out of concept scope
type HttpClient = unknown; // placeholder; out of concept scope

type RecordedEvent =
    { kind: 'clock.now'; at: bigint; } |
    { kind: 'random.uuid'; produced: string; } |
    { kind: 'fs.write'; path: string; bytes: number; contentHash: string; } |
    { kind: 'log.info'; msg: string; fields?: Fields; } |
    { kind: 'http.request'; method: string; url: string; bodyHash?: string; };

type RuntimeSnapshot = unknown; // simulation-specific replay payload
```

Source: [Capability Handles](../authoring/capability-handles.md). These are
illustrative architecture patterns, not canonical contracts owned by
`@overkill-dev/engine`.

## Failure Artifacts

```ts
type DiffArtifact = {
    readonly kind: 'value' | 'string' | 'object' | 'array';
    readonly expected: SerializedValue;
    readonly actual: SerializedValue;
    readonly ops?: ReadonlyArray<DiffOperation>;
    readonly hunks?: ReadonlyArray<Hunk>;
};

type BoundaryFailureEvidence = {
    readonly timestamp: string;
    readonly workerId: string | null;
    readonly nodeVersion: string | null;
    readonly capture: 'automatic';
    readonly completeness: 'best-effort';
    readonly activeWork: readonly { readonly work: WorkId; readonly attempt: AttemptId; }[];
};

type WorkerCrash = BoundaryFailureEvidence & {
    readonly kind: 'worker-crash';
    readonly reason: string;
    readonly exitCode: number | null;
    readonly signal: string | null;
    readonly coreDumpPath: string | null;
    readonly nativeAddons: readonly string[] | null;
};

type ProcessExhaustion = BoundaryFailureEvidence & {
    readonly kind: 'process-exhaustion';
    readonly metric: keyof ProcessBudgets;
    readonly budget: number;
    readonly observed: number;
    readonly enforcement: 'v8-heap-limit' | 'sampled' | 'post-test-diagnostic';
    readonly processUsageSamplingIntervalMilliseconds: number | null;
    readonly samples: readonly ProcessUsageSnapshot[];
};

// see runtime-behavior.md § Test Debug Mode
type RunDebugRequest =
    { readonly mode: 'off' | 'all'; readonly selectors: readonly []; } |
    { readonly mode: 'selected'; readonly selectors: NonEmptyReadonlyArray<string>; };

type ExecuteDebugSelection =
    { readonly mode: 'off' | 'all'; } |
    { readonly mode: 'selected'; readonly work: readonly WorkId[]; };
type DebugRecordingProvider = {
    readonly name: string;
    readonly recorded: () => readonly unknown[];
};
type TestDebugScope = {
    readonly includeRecording: (provider: DebugRecordingProvider) => void;
};
type DebugMeasurement =
    { readonly availability: 'unavailable'; readonly reason: string; } |
    {
        readonly availability: 'available';
        readonly value: number;
        readonly method: string;
        readonly scope: 'thread' | 'process';
        readonly overlappingWork: readonly WorkId[];
    };
type TimelineEntry = {
    readonly kind: 'body-start' | 'assert' | 'require' | 'plan' | 'body-end' | 'rejection';
    readonly atNanoseconds: string;
    readonly declared: number | null;
    readonly label: string | null;
    readonly sourceLocations: readonly SourceLocation[];
    readonly reason: SerializedValue | null;
};
type DebugStats = {
    readonly assertCount: number;
    readonly requireCount: number;
    readonly handleCallCount: number;
    readonly moduleLoadCount: number;
    readonly uncachedModuleLoadCount: { readonly availability: 'unavailable'; readonly reason: string; };
    readonly unaccountedGapMs: { readonly availability: 'unavailable'; readonly reason: string; };
    readonly heapGrowthBytes: number | null;
    readonly handleLeakCount: number | null;
    readonly softTimeoutHeadroomMs: number | null;
};
type TestDebugArtifact = {
    readonly id: ArtifactId & {
        readonly subtype: 'debug';
        readonly attempt: AttemptId;
        readonly scope: Extract<ArtifactScope, { readonly kind: 'case'; }>;
    };
    readonly source: 'native' | 'boundary-captured';
    readonly payload: {
        readonly kind: 'debug';
        readonly schemaVersion: 1;
        readonly verdict: TestVerdict;
        readonly outcome: TestOutcome['kind'] | null;
        readonly durationMicroseconds: number;
        readonly timeline: readonly TimelineEntry[];
        readonly recordings: readonly {
            readonly name: string;
            readonly events: readonly SerializedValue[];
            readonly error: SerializedValue | null;
        }[];
        readonly moduleLoads: readonly {
            readonly phase: 'resolve' | 'load';
            readonly specifier: string;
            readonly resolvedUrl: string | null;
            readonly atNanoseconds: string;
            readonly durationMicroseconds: number;
        }[];
        readonly cpuTimeMs: DebugMeasurement;
        readonly heapBeforeBytes: DebugMeasurement;
        readonly heapAfterBytes: DebugMeasurement;
        readonly sampledHeapPeakBytes: DebugMeasurement;
        readonly activeHandlesDelta: DebugMeasurement;
        readonly stats: DebugStats;
        readonly plan: { readonly declared: number; readonly recorded: number; } | null;
        readonly completeness: 'complete' | 'truncated' | 'incomplete';
        readonly droppedEntries: number;
    };
};

import type { JsonValue } from 'type-fest';

type WitnessHeader = {
    readonly version: 1;
    readonly producedBy: { readonly library: string; readonly libraryVersion: string; };
    readonly case: CaseId;
};

type EncodedPropertyInput = {
    readonly format: { readonly name: string; readonly version: number; };
    readonly codec: { readonly name: string; readonly version: number; };
    readonly payload: JsonValue;
};

type PropertyWitnessTarget =
    { readonly kind: 'property-value'; } |
    {
        readonly kind: 'forall';
        readonly location: SourceLocation;
        readonly occurrence: number;
        readonly key: string | null;
    };

type PropertyWitnessFile = WitnessHeader & {
    readonly kind: 'property';
    readonly seed: string;
    readonly runtimes: ReadonlyArray<RuntimeId>;
    readonly target: PropertyWitnessTarget;
    readonly counterexample: EncodedPropertyInput;
    readonly failureIdentity: JsonValue | null;
    readonly shrinkPath: ReadonlyArray<number> | null;
};

type SimulationWitnessFile = WitnessHeader & {
    readonly kind: 'simulation';
    readonly seed: string | null;
    readonly simulation: { readonly name: string; readonly payload: JsonValue; };
    readonly resource: { readonly name: string; } | null;
    readonly scenario: string | null;
    readonly runtimeSnapshot: JsonValue;
    readonly faultConfiguration: JsonValue;
};

type WitnessFile = PropertyWitnessFile | SimulationWitnessFile;
```

Canonical: [Failure Artifacts](../authoring/failure-artifacts.md).

## Property Testing

```ts
type PropertyPolicy = {
    readonly version: 1;
    readonly newTrials: number;
    readonly maxSize: number;
    readonly maxDepth: number;
    readonly maxAutomaticEdges: number;
    readonly maxExhaustiveValues: number;
    readonly maxWork: number;
    readonly maxShrinkWork: number;
    readonly maxLabels: number;
    readonly maxRetainedInputs: number;
};

type PropertySettings = Readonly<Partial<Omit<PropertyPolicy, 'version'>>>;

type PropertyCodecPayload =
    null |
    undefined |
    boolean |
    string |
    number |
    bigint |
    ReadonlyArray<PropertyCodecPayload> |
    { readonly [key: string]: PropertyCodecPayload; } |
    Date |
    RegExp |
    ReadonlyMap<PropertyCodecPayload, PropertyCodecPayload> |
    ReadonlySet<PropertyCodecPayload> |
    ArrayBuffer |
    ArrayBufferView;

type PropertyCodecDecoder<Value> = {
    readonly version: number;
    readonly decode: (payload: unknown) => Value;
};

type PropertyInputCodec<Value> = PropertyCodecDecoder<Value> & {
    readonly name: string;
    readonly encode: (value: Value) => PropertyCodecPayload;
    readonly previousDecoders: ReadonlyArray<PropertyCodecDecoder<Value>>;
};

declare const generatorBrand: unique symbol;

type Generator<Value> = {
    readonly [generatorBrand]: true;
    readonly map: <Output>(transform: (value: Value) => Output) => Generator<Output>;
    readonly flatMap: <Output>(transform: (value: Value) => Generator<Output>) => Generator<Output>;
    readonly filter: (predicate: (value: Value) => boolean) => Generator<Value>;
    readonly withCodec: (codec: PropertyInputCodec<Value>) => Generator<Value>;
};

type NumberBounds = {
    readonly min: number;
    readonly max: number;
};

type BigintBounds = {
    readonly min: bigint;
    readonly max: bigint;
};

type LengthBounds = {
    readonly minLength: number;
    readonly maxLength: number;
};

type GeneratorConstant = bigint | boolean | number | string | null | undefined;
type GeneratorVariant<Value> = Value extends unknown ? Generator<Value> : never;
type GeneratorAlternative<Value> = Generator<Value> | GeneratorVariant<Value>;

type RecursiveGeneratorDefinition<Value> = {
    readonly leaf: GeneratorAlternative<Value>;
    readonly branch: (child: Generator<Value>) => GeneratorAlternative<Value>;
    readonly maxDepth: number;
};

declare const gen: {
    readonly boolean: () => Generator<boolean>;
    readonly integer: (bounds: NumberBounds) => Generator<number>;
    readonly number: (...bounds: readonly [] | readonly [NumberBounds]) => Generator<number>;
    readonly bigint: (bounds: BigintBounds) => Generator<bigint>;
    readonly string: (...bounds: readonly [] | readonly [LengthBounds]) => Generator<string>;
    readonly bytes: (...bounds: readonly [] | readonly [LengthBounds]) => Generator<Uint8Array>;
    readonly constant: <const Value extends GeneratorConstant>(value: Value) => Generator<Value>;
    readonly array: <Value>(
        element: Generator<Value>,
        ...bounds: readonly [] | readonly [LengthBounds]
    ) => Generator<Value[]>;
    readonly tuple: <Values extends unknown[]>(
        ...elements: { readonly [Key in keyof Values]: Generator<Values[Key]>; }
    ) => Generator<Values>;
    readonly record: <Values extends Record<string, unknown> = Record<PropertyKey, never>>(
        fields: { readonly [Key in keyof Values]: Generator<Values[Key]>; }
    ) => Generator<Values>;
    readonly choice: <Values extends [unknown, ...unknown[]]>(
        ...alternatives: { readonly [Key in keyof Values]: Generator<Values[Key]>; }
    ) => Generator<Values[number]>;
    readonly recursive: <Value>(definition: RecursiveGeneratorDefinition<Value>) => Generator<Value>;
};

type PropertySampleScope<Value = unknown> = TestScope & {
    readonly reconstructInput: () => Value;
    readonly inconclusive: (reason: string) => never;
    readonly target: (label: string, score: number) => void;
    readonly cover: (label: string, condition: boolean) => void;
    readonly failureKey: (key: string) => void;
};

type PropertyBody<Value> = (
    value: Value,
    sample: PropertySampleScope<Value>
) => AssertionResult | Promise<AssertionResult>;

type PropertyExample<Value> = () => Value;
type PropertyCoverageRequirement = {
    readonly label: string;
    readonly minimumPercent: number;
};

type PropertyInvocationBody<Value> = {
    readonly generator: Generator<Value>;
    readonly test: PropertyBody<Value>;
};

type PropertyInvocation<Value> =
    PropertyInvocationBody<Value> |
    (PropertyInvocationBody<Value> & {
        readonly examples: ReadonlyArray<PropertyExample<Value>>;
    }) |
    (PropertyInvocationBody<Value> & {
        readonly coverage: ReadonlyArray<PropertyCoverageRequirement>;
    }) |
    (PropertyInvocationBody<Value> & {
        readonly examples: ReadonlyArray<PropertyExample<Value>>;
        readonly coverage: ReadonlyArray<PropertyCoverageRequirement>;
    });

type PropertyDefinitionBody<Value> = PropertyInvocation<Value> & { readonly title: string; };
type PropertyDefinition<Value> =
    PropertyDefinitionBody<Value> |
    (PropertyDefinitionBody<Value> & {
        readonly settings: PropertySettings;
    });

type PropertyForall = {
    <Value>(generator: Generator<Value>, body: PropertyBody<Value>): Promise<AssertionResult>;
    <Value>(invocation: PropertyInvocation<Value>): Promise<AssertionResult>;
};

type PropertyCaseScope = TestScope & { readonly forall: PropertyForall; };

type GeneratorSampleRequest = {
    readonly seed: bigint;
    readonly count: number;
    readonly size: number;
    readonly depth: number;
};

declare function property<Value>(definition: PropertyDefinition<Value>): TestCase;
declare function defineCodec<Value>(definition: PropertyInputCodec<Value>): PropertyInputCodec<Value>;
declare function withProperties(
    body: (scope: PropertyCaseScope) => AssertionResult | Promise<AssertionResult>
): TestBody;
declare function withProperties(
    body: (scope: PropertyCaseScope) => AssertionResult | Promise<AssertionResult>,
    settings: PropertySettings
): TestBody;
type RelationObservation<Input, Output> = {
    readonly input: Input;
    readonly output: Output;
};

type RelationObservations<Input, Output> = {
    readonly original: RelationObservation<Input, Output>;
    readonly transformed: RelationObservation<Input, Output>;
};

type RelationDefinition<Input, Output> = {
    readonly transform: (input: Input) => Input | Promise<Input>;
    readonly run: (input: Input, sample: PropertySampleScope) => Output | Promise<Output>;
    readonly check: (
        observations: RelationObservations<Input, Output>,
        sample: PropertySampleScope
    ) => AssertionResult | Promise<AssertionResult>;
};

declare function relation<Input, Output>(
    definition: RelationDefinition<Input, Output>
): PropertyBody<Input>;

declare function sampleGenerator<Value>(
    generator: Generator<Value>,
    request: GeneratorSampleRequest
): ReadonlyArray<Value>;
```

Input-coverage requirements are invocation-local: both property declarations
and object-form forall accept an independent coverage field containing readonly
`{ label: string; minimumPercent: number }` requirements. Omission means no
requirements.

These are the primitive authoring forms. Examples are typed input factories on their
own invocation, separate from collected policy. Trial-local `sample.failureKey(key)` supplies stable failure-key overrides.
Collected property settings supply exploration defaults and overrides; timeout and process supervision remain profile-owned. Codec versions and standard payload shapes
are validated at runtime; custom decoders validate external payloads before
returning a reconstructed value.

Canonical: [Property-Based Testing Resolution](../authoring/higher-test-layers.md#property-based-testing-resolution).

## Simulation Definitions

```ts
type SimulationScenario = {
    readonly title: string;
};

type SimulationDefinition<Scenario extends string> = {
    readonly name: string;
    readonly scenarios: Readonly<Record<Scenario, SimulationScenario>> & {
        readonly default: SimulationScenario;
    };
};

type ScenarioKeyOf<Simulation> = Simulation extends SimulationDefinition<infer Scenario> ? Scenario
    : never;

type SimulatedHttpServerDefinition<Scenario extends string> = {
    readonly name: string;
    readonly scenarios: Readonly<Record<Scenario, SimulationScenario>>;
    readonly handle: (
        request: Request,
        scenario: {
            readonly descriptor: SimulationScenario;
            readonly key: Scenario;
        }
    ) => Response | Promise<Response>;
};

type SimulatedHttpServerHandle<Scenario extends string> = {
    readonly baseUrl: string;
    readonly dispose: () => Promise<void>;
    readonly scenarioUrl: (scenario: Scenario, path: string) => string;
    readonly transcript: HttpTranscript<{ readonly scenario: string | null; }>;
    readonly [Symbol.asyncDispose]: () => Promise<void>;
};

type FixedSimulatedHttpServerHandle = {
    readonly baseUrl: string;
    readonly dispose: () => Promise<void>;
    readonly transcript: HttpTranscript<{ readonly scenario: string; }>;
    readonly [Symbol.asyncDispose]: () => Promise<void>;
};

declare function startFixedSimulatedHttpServer<const Scenario extends string>(
    options: {
        readonly host?: string;
        readonly port?: number;
        readonly simulation: SimulatedHttpServerDefinition<Scenario>;
        readonly scenario: NoInfer<Scenario>;
    }
): Promise<FixedSimulatedHttpServerHandle>;

type RecordedHttpBody =
    { readonly kind: 'absent'; } |
    { readonly bytes: Uint8Array; readonly kind: 'complete'; } |
    { readonly bytes: Uint8Array; readonly kind: 'truncated'; readonly originalByteLength: number; } |
    {
        readonly kind: 'unavailable';
        readonly reason: 'body-not-observed' | 'transport-does-not-expose-body';
    };

type HttpTranscript<Context = null> = TranscriptView<
    readonly ['http', HttpInteraction<Context>] |
    readonly ['capture-error', { readonly message: string; readonly source: string; }]
>;

type ExecutionRequirement =
    { kind: 'serial'; } |
    { kind: 'single-worker'; } |
    { kind: 'exclusive-resource'; name: string; } |
    { kind: 'capacity-weight'; weight: number; } |
    { kind: 'affinity-key'; key: string; } |
    { kind: 'duplicate-execution'; safety: 'idempotent' | 'disposable-isolated'; } |
    { kind: 'fault-domain'; key: string; } |
    { kind: 'startup-budget-milliseconds'; minimumMilliseconds: number; };
```

Canonical: [Deterministic Simulation Testing](../authoring/deterministic-simulation.md).

## Portable Implementation References

Shared module references preserve the existing family-reference shape. Input
parsers stay in the declaration environment and are reconstructed at execution
boundaries; only their validated lossless JSON output enters frozen facts.

```ts
type ModuleReference = {
    readonly moduleUrl: string;
    readonly exportName: string;
};

type PortableValue = boolean | number | string | null | readonly PortableValue[] | {
    readonly [key: string]: PortableValue;
};

type ImplementationInputContext = { readonly projectRoot: string; };

type ImplementationReference<Input extends PortableValue> = {
    readonly kind: 'implementation-reference';
    readonly module: ModuleReference;
    readonly realm: 'browser' | 'host';
    readonly version: string;
    readonly input: PortableValue;
    readonly parseInput: (input: unknown, context: ImplementationInputContext) => Input;
    readonly dynamicModules: readonly ModuleReference[];
};

type ImplementationExport<Implementation> = {
    readonly version: string;
    readonly implementation: Implementation;
};
```

`defineImplementationReference` creates immutable declarations.
`defineBodyReference` creates an opaque body descriptor for
`engine.createTestCase`; its named export contains a version and an
implementation receiving the ordinary scope and validated input.

Resources use `defineResourceOwnerReference` and `defineResourceConsumerReference`
for role-specific callbacks. `defineResourceReference` retains scope, dependency,
scenario, requirement, and workload declarations. Standalone referenced sessions
supply an explicit project root and retain verified delivery through disposal.

`prepareImplementation` freezes a native host graph without evaluating its
implementations. `withPreparedImplementation` verifies the frozen input and
graph, validates the named export through the caller's implementation parser,
and keeps module delivery active throughout the admission callback. Computed
imports require declared candidate graphs. Native host delivery supports ESM,
stripped TypeScript, JSON, and Node builtins; unsupported realms and formats
fail compatibility validation. Browser harnesses own their delivery path.

Canonical: [Portable Implementation References](../architecture/package-architecture.md#portable-implementation-references).

## Resource And Runtime Descriptors

Resource-check snapshots retain execution and acquisition identity independently
of the body assertion recorder. Failed attempt checks use the terminal
`resource-check` failure variant; shared lifetime failures affect run status
without changing case counts. Standalone closure throws `ResourceCheckError`,
whose `resourceChecks()` method returns retained snapshots alongside inherited
aggregate errors.

```ts
type ResourceCheckOwner = {
    readonly run: string;
    readonly id: string;
    readonly scope: ResourceScope;
};
type ResourceCheckInterval =
    { readonly kind: 'lifetime'; } |
    { readonly kind: 'attempt'; readonly work: WorkId; readonly attempt: AttemptId; };
type ResourceCheckCompleteness =
    { readonly kind: 'complete'; } |
    { readonly kind: 'incomplete'; readonly reasons: ReadonlyArray<string>; };
type ResourceCheckSnapshot = {
    readonly owner: ResourceCheckOwner;
    readonly resource: string;
    readonly revision: number;
    readonly interval: ResourceCheckInterval;
    readonly passing: number;
    readonly failures: ReadonlyArray<{ readonly target: string | null; readonly check: FailedCheck; }>;
    readonly errors: ReadonlyArray<
        { readonly interval: ResourceCheckInterval; readonly target: string | null; readonly cause: unknown; }
    >;
    readonly status: ResourceCheckCompleteness | { readonly kind: 'open'; };
};
type ResourceCheckFailure = {
    readonly kind: 'resource-check';
    readonly owner: ResourceCheckOwner;
    readonly resource: string;
    readonly interval: Extract<ResourceCheckInterval, { readonly kind: 'attempt'; }>;
    readonly failures: NonEmptyReadonlyArray<{ readonly target: string | null; readonly check: FailedCheck; }>;
};
```

Runtime descriptors carry body-target requirements separately from resource
owners and metric collectors. Browser-executed and Host-driven browser
automation are integration/benchmark placements, never microtest/property
targets or new families. Collector capabilities cannot silently change body
placement. Module/export references deliver incompatible implementations to
their declared realm; native handles/closures are not serialized. See
[Browser Execution And Placement](../architecture/runtime-behavior.md#browser-execution-and-placement)
for the shared planning contract. The resource types below do not by themselves
establish cross-realm compatibility.

The observer installer receives `handle`, `resource`, `signal`, `ledger`, and
`cleanup`. Register acquired listener/infrastructure cleanup with
`cleanup.defer(signal => ...)` before awaiting further installation. Return
`prepare({ interval, signal })` and `finalize({ interval, signal })`; finalization
returns `{ kind: 'complete' }` or `{ kind: 'incomplete', reasons }` after draining
the adapter's delivery boundary. Ledger writes carry explicit lifetime or
work/attempt intervals and nullable target identity. `resourceChecks()` returns
retained snapshots without changing body assertion counts. Outcome/evidence
delivery is a separate implementation milestone.
`ledger.requestStop(interval, target, cause)` accepts either
`{ kind: 'check', check }` or `{ kind: 'observation-error', error }` and records
the cause before requesting cancellation. Recorded observation errors make
finalization incomplete even when an adapter returns `complete`.

`withResourceChecks(resource, observer)` adds the shared observer lifecycle and
durable findings ledger. It does not reuse body assertion counts or resettable
transcripts. `withFailureArtifacts(resource, prepare)` handles provisional
live evidence; finalized closure evidence uses the same attempt ownership.
`withWitnessReplay(resource, restore)` receives a fresh owner handle, validated
simulation witness, signed nullable seed, and signal before handle projection.
See [Resource-Owned Checks And Observers](../architecture/package-architecture.md#resource-owned-checks-and-observers)
and [Witness Replay](../architecture/reproducibility.md#replay-witnesses-for-properties-and-simulations)
for the owning lifecycle and compatibility contracts.

```ts
type ResourceScope = 'per-run' | 'per-file' | 'per-suite' | 'per-case' | 'shared-per-worker';

type ResourceDependencies = Readonly<Record<string, ResourceDefinition<unknown>>>;
type EmptyResourceDependencies = Readonly<Record<PropertyKey, never>>;

type ResourceContext<Resources extends ResourceDependencies> = {
    readonly [Key in keyof Resources]: ResourceHandle<Resources[Key]>;
};

type ScenarioTiming = 'acquire' | 'request-routed';

type ResourceScenarioSlot<
    Scenario extends string = string,
    Timing extends ScenarioTiming = ScenarioTiming
> = {
    readonly default: Scenario;
    readonly timing: Timing;
    readonly values: readonly [Scenario, ...Scenario[]];
};

type ResourceScenarioSlots = Readonly<Record<string, ResourceScenarioSlot>>;

type ResourceScenarioBindings<Scenarios extends ResourceScenarioSlots> = {
    readonly [Slot in keyof Scenarios]: Scenarios[Slot]['values'][number];
};

type ResourceScenarioBindingsForTiming<
    Scenarios extends ResourceScenarioSlots,
    Timing extends ScenarioTiming
> = {
    readonly [Slot in keyof Scenarios as Timing extends Scenarios[Slot]['timing'] ? Slot : never]:
        Scenarios[Slot]['values'][number];
};

type ResourceWorkload<Parameters extends WorkloadParameters> = {
    readonly id: WorkloadId;
    readonly parameters: Parameters;
};

type ResourceWorkloadParser<Parameters extends WorkloadParameters> = (parameters: WorkloadParameters) => Parameters;

type ResourceCreationContext<
    Dependencies extends ResourceDependencies = Readonly<Record<never, never>>,
    Scenarios extends ResourceScenarioSlots = Readonly<Record<never, never>>,
    Parameters extends WorkloadParameters = never
> = {
    readonly dependencies: ResourceContext<Dependencies>;
    readonly scenarios: ResourceScenarioBindingsForTiming<Scenarios, 'acquire'>;
    readonly signal: AbortSignal;
    readonly workload: readonly [Parameters] extends readonly [never] ? null : ResourceWorkload<Parameters>;
};

type ResourceDisposalContext<
    Dependencies extends ResourceDependencies = Readonly<Record<never, never>>,
    Scenarios extends ResourceScenarioSlots = Readonly<Record<never, never>>,
    Parameters extends WorkloadParameters = never
> = {
    readonly dependencies: ResourceContext<Dependencies>;
    readonly scenarios: ResourceScenarioBindingsForTiming<Scenarios, 'acquire'>;
    readonly signal: AbortSignal;
    readonly workload: readonly [Parameters] extends readonly [never] ? null : ResourceWorkload<Parameters>;
};

type ResourceHandleExposureContext<
    Scenarios extends ResourceScenarioSlots = Readonly<Record<never, never>>
> = {
    readonly scenarios: ResourceScenarioBindingsForTiming<Scenarios, 'request-routed'>;
};

type ResourceProjectionPayload =
    boolean |
    null |
    number |
    string |
    readonly ResourceProjectionPayload[] |
    { readonly [key: string]: ResourceProjectionPayload; };

type ResourceProjectionContext<Dependencies extends ResourceDependencies = Readonly<Record<never, never>>> = {
    readonly dependencies: ResourceContext<Dependencies>;
};

type ResourceDefinition<
    OwnerHandle,
    Dependencies extends ResourceDependencies = Readonly<Record<never, never>>,
    ConsumerHandle = OwnerHandle,
    Scenarios extends ResourceScenarioSlots = Readonly<Record<never, never>>,
    Parameters extends WorkloadParameters = never
> = {
    readonly dependencies: Dependencies;
    readonly name: string;
    readonly scope: ResourceScope;
    readonly requirements: ReadonlyArray<ExecutionRequirement>;
    readonly scenarios: Scenarios;
    readonly workload: readonly [Parameters] extends readonly [never] ? null : ResourceWorkloadParser<Parameters>;
    readonly acquire: (
        context: ResourceCreationContext<Dependencies, Scenarios, Parameters>
    ) => OwnerHandle | Promise<OwnerHandle>;
    readonly deserializeHandle?: (
        payload: ResourceProjectionPayload,
        context: ResourceProjectionContext<Dependencies>
    ) => ConsumerHandle;
    readonly dispose:
        null |
        ((
            handle: OwnerHandle,
            context: ResourceDisposalContext<Dependencies, Scenarios, Parameters>
        ) => void | Promise<void>);
    readonly exposeHandle:
        null |
        ((handle: ConsumerHandle, context: ResourceHandleExposureContext<Scenarios>) => ConsumerHandle);
    readonly serializeHandle?: (
        handle: OwnerHandle,
        context: ResourceProjectionContext<Dependencies>
    ) => ResourceProjectionPayload;
};

type ResourceHandle<Resource extends ResourceDefinition<unknown>> = Resource extends {
    readonly deserializeHandle: (payload: never, context: never) => infer Handle;
} ? Handle
    : Resource extends ResourceDefinition<infer Handle> ? Handle
    : never;

type RuntimeDefinition<
    Name extends string,
    Resources extends Readonly<Record<string, ResourceDefinition<unknown>>>,
    Scenarios extends ResourceScenarioSlots = Readonly<Record<never, never>>
> = {
    readonly kind: 'runtime';
    readonly name: Name;
    readonly dimensions: RuntimeDimensions;
    readonly resources: Resources;
    readonly requirements: ReadonlyArray<ExecutionRequirement>;
    readonly scenarios: Scenarios;
    readonly scenario: (
        bindings: Partial<ResourceScenarioBindings<Scenarios>>
    ) => RuntimeDefinition<Name, Resources, Scenarios>;
};

type RuntimeVariantBody<
    Resources extends Readonly<Record<string, ResourceDefinition<unknown>>>,
    Scenarios extends ResourceScenarioSlots
> = {
    readonly name: string;
    readonly dimensions: RuntimeDimensions;
    readonly resources: Resources;
    readonly requirements: ReadonlyArray<ExecutionRequirement>;
    readonly scenarios: Scenarios;
};

type RuntimeMatrixVariant<
    VariantId extends string,
    Runtime extends RuntimeDefinition<
        string,
        Readonly<Record<string, ResourceDefinition<unknown>>>,
        ResourceScenarioSlots
    >
> = {
    readonly id: VariantId;
    readonly runtime: Runtime;
};

type RuntimeMatrix<
    Name extends string,
    Variants extends Readonly<
        Record<
            string,
            RuntimeMatrixVariant<
                string,
                RuntimeDefinition<
                    string,
                    Readonly<Record<string, ResourceDefinition<unknown>>>,
                    ResourceScenarioSlots
                >
            > |
            RuntimeVariantBody<
                Readonly<Record<string, ResourceDefinition<unknown>>>,
                ResourceScenarioSlots
            >
        >
    >
> = {
    readonly kind: 'runtime-matrix';
    readonly name: Name;
    readonly variants: Variants;
};

type RuntimeGraph =
    RuntimeDefinition<
        string,
        Readonly<Record<string, ResourceDefinition<unknown>>>,
        ResourceScenarioSlots
    > |
    RuntimeMatrix<
        string,
        Readonly<
            Record<
                string,
                RuntimeVariantBody<
                    Readonly<Record<string, ResourceDefinition<unknown>>>,
                    ResourceScenarioSlots
                >
            >
        >
    > |
    ComposedRuntimes<readonly [RuntimeGraph, ...RuntimeGraph[]]>;

type ComposedRuntimes<Runtimes extends readonly [RuntimeGraph, ...RuntimeGraph[]]> = {
    readonly kind: 'composed-runtimes';
    readonly runtimes: Runtimes;
};

type PublicRuntimeNames<Graph extends RuntimeGraph> = string;

type PublicRuntimeContext<
    Graph extends RuntimeGraph,
    RuntimeName extends PublicRuntimeNames<Graph>
> = Readonly<Record<string, unknown>>;

type RuntimeContext<
    Runtime extends RuntimeDefinition<string, Readonly<Record<string, ResourceDefinition<unknown>>>>
> = {
    readonly [Key in keyof Runtime['resources']]: ResourceHandle<Runtime['resources'][Key]>;
};

type RuntimeGraphContext<Graph extends RuntimeGraph> = {
    readonly [RuntimeName in PublicRuntimeNames<Graph>]: PublicRuntimeContext<Graph, RuntimeName>;
};

type RuntimeContextComposition<BaseContext, Graph extends RuntimeGraph> = BaseContext & {
    readonly runtimes: RuntimeGraphContext<Graph>;
};

type StartRuntimeRequest<
    Runtime extends RuntimeDefinition<string, Readonly<Record<string, ResourceDefinition<unknown>>>>
> = {
    readonly runtime: Runtime;
    readonly signal: AbortSignal;
} | {
    readonly runtime: Runtime;
    readonly signal: AbortSignal;
    readonly workload: WorkloadInput;
};

type RuntimeSessionDisposalContext = {
    readonly signal: AbortSignal;
};

type RuntimeSession<
    Runtime extends RuntimeDefinition<string, Readonly<Record<string, ResourceDefinition<unknown>>>>
> =
    AsyncDisposable &
    {
        readonly context: RuntimeContext<Runtime>;
        readonly disposeOnce: (context: RuntimeSessionDisposalContext) => Promise<void>;
    };

type ResourceLifecycleFailure = {
    readonly cause: unknown;
    readonly phase: 'acquire' | 'dispose' | 'graph';
    readonly resourceName: string;
};

declare class ResourceLifecycleError extends Error {
    public failures(): readonly ResourceLifecycleFailure[];
}

type RuntimeTestScope<Graph extends RuntimeGraph, Scope extends TestScope = TestScope> = Scope & {
    readonly runtimes: RuntimeGraphContext<Graph>;
};

type RuntimeTestBody<Graph extends RuntimeGraph, Scope extends TestScope = TestScope> = (
    scope: RuntimeTestScope<Graph, Scope>
) => ReturnType<TestBody>;

type ResourceAttachedTestBody<Body, AttachmentMarker> =
    Body &
    Readonly<Record<never, AttachmentMarker>>;

type RuntimeWrappedTestBody<Graph extends RuntimeGraph, Scope extends TestScope = TestScope> = ResourceAttachedTestBody<
    (scope: Scope) => ReturnType<TestBody>,
    Graph
>;

type TestBodyExecutionRequirementSummary = Readonly<Record<string, unknown>>;

type TestBodyDirectResourceAttachmentSummary = {
    readonly key: string;
    readonly resourceName: string;
};

type TestBodyResourceSummary = {
    readonly dependencies: ReadonlyArray<string>;
    readonly name: string;
    readonly requirements: ReadonlyArray<TestBodyExecutionRequirementSummary>;
    readonly scope: string;
};

type TestBodyRuntimeSummary = {
    readonly dimensions: Readonly<Record<string, string>>;
    readonly name: string;
    readonly requirements: ReadonlyArray<TestBodyExecutionRequirementSummary>;
    readonly resources: ReadonlyArray<TestBodyDirectResourceAttachmentSummary>;
};

type TestBodyResourceAttachments = {
    readonly directResources: ReadonlyArray<TestBodyDirectResourceAttachmentSummary>;
    readonly resourceGraph: ReadonlyArray<TestBodyResourceSummary>;
    readonly runtimeGraphs: ReadonlyArray<TestBodyRuntimeSummary>;
};

declare function hasAttachedResourceDescriptors(attachments: TestBodyResourceAttachments): boolean;

type ResourceMap = Readonly<Record<string, ResourceDefinition<unknown>>>;

type ResourceScopeContext<Resources extends ResourceMap> = {
    readonly [Key in keyof Resources]: ResourceHandle<Resources[Key]>;
};

type ResourceTestScope<Resources extends ResourceMap, Scope extends TestScope = TestScope> = Scope & {
    readonly resources: ResourceScopeContext<Resources>;
};

type ResourceTestBody<Resources extends ResourceMap, Scope extends TestScope = TestScope> = (
    scope: ResourceTestScope<Resources, Scope>
) => ReturnType<TestBody>;

type ResourceWrappedTestBody<
    Resources extends ResourceMap,
    Scope extends TestScope = TestScope
> = ResourceAttachedTestBody<
    (scope: Scope) => ReturnType<TestBody>,
    Resources
>;

type RuntimeMatrixDefinition<Name extends string, Variants extends RuntimeVariantMap> = {
    readonly name: Name;
    readonly variants: Variants;
};

type RuntimeVariantMap = Readonly<
    Record<
        string,
        RuntimeVariantBody<
            Readonly<Record<string, ResourceDefinition<unknown>>>,
            ResourceScenarioSlots
        >
    >
>;

declare function defineRuntimeMatrix<
    const Name extends string,
    const Variants extends RuntimeVariantMap
>(definition: RuntimeMatrixDefinition<Name, Variants>): RuntimeMatrix<Name, Variants>;

declare function composeRuntimes<const Runtimes extends readonly [RuntimeGraph, ...RuntimeGraph[]]>(
    ...runtimes: Runtimes
): ComposedRuntimes<Runtimes>;

declare function withRuntime<Graph extends RuntimeGraph, Scope extends TestScope = TestScope>(
    runtime: Graph,
    body: RuntimeTestBody<Graph, Scope>
): RuntimeWrappedTestBody<Graph, Scope>;

declare function withResource<
    Resource extends ResourceDefinition<unknown>,
    Scope extends TestScope = TestScope
>(
    resource: Resource,
    body: ResourceTestBody<Record<Resource['name'], Resource>, Scope>
): ResourceWrappedTestBody<Record<Resource['name'], Resource>, Scope>;

declare function withResources<Resources extends ResourceMap, Scope extends TestScope = TestScope>(
    resources: Resources,
    body: ResourceTestBody<Resources, Scope>
): ResourceWrappedTestBody<Resources, Scope>;

declare function defineSimulatedHttpServer<const Scenario extends string>(
    definition: SimulatedHttpServerDefinition<Scenario>
): SimulatedHttpServerDefinition<Scenario>;

type LocalServiceAddressRequest =
    { readonly kind: 'loopback'; readonly port: number; } |
    { readonly host: string; readonly kind: 'host'; readonly port: number; };

type SimulatedHttpServerResourceHandle<Scenario extends string> = {
    readonly baseUrl: string;
    readonly scenarioUrl: (scenario: Scenario, path: string) => string;
};

declare function createSimulatedHttpServerResource<const Scenario extends string>(
    options: {
        readonly address: LocalServiceAddressRequest;
        readonly simulation: SimulatedHttpServerDefinition<Scenario>;
    }
): ResourceDefinition<SimulatedHttpServerResourceHandle<Scenario>>;
```

Resource sessions acquire dependency branches when prerequisites are ready,
share one handle per descriptor in the session, and dispose once in reverse
dependency order. Runner-managed resource wrappers use the declared scope:
`per-run` for the selected run, `per-file` for each source file, `per-suite`
for each file plus suite path, `per-case` for one case, and
`shared-per-worker` for one executor worker. Runtime scopes expose
`scope.runtimes.<runtimeName>`. Direct resources expose
`scope.resources.<resourceKey>`. Transitive dependencies remain internal
unless the runtime or resource map lists them directly.

`per-run` resources must define `serializeHandle(...)` and
`deserializeHandle(...)` because the owner handle may live outside the
consumer execution context. `per-file` and `per-suite` resources may define
the same projection hooks when their owner handle differs from the injected
consumer handle. `per-case` and `shared-per-worker` handles stay local to
their execution owner.

`withRuntime(runtime, body)`, `withResource(resource, body)`, and
`withResources(resources, body)` carry first-party descriptor attachment
metadata. They do not receive already acquired handles. Collection stores an
IPC-safe summary with public resource keys, stable descriptor names, dependency
edges, scopes, dimensions, and requirements before scheduling. Planning lowers
those summaries into placement constraints, expands runtime matrices, and
execution injects acquired or projected handles into `scope.runtimes` and
`scope.resources` when handles exist.
Nested first-party wrappers normalize to one descriptor set before planning.
Duplicate public `scope.resources` keys and public `scope.runtimes` names are
rejected. Equal resource keys may appear under different runtime names because
those handles are namespaced by `scope.runtimes.<runtimeName>`.
Microtest profiles reject resource descriptors before body execution.
Rejection is based on the collected attachment descriptors, not on which
authoring wrapper or facade attached them.

Canonical: [Package Architecture](../architecture/package-architecture.md) for package ownership and
[Higher Test Layers](../authoring/higher-test-layers.md) for intended process usage.

## Illustrative Placeholders Without Domain Definitions

These names appear in code samples to keep the example readable. They are
not part of the Overkill API surface; treat them as `unknown` unless the
sample explicitly defines them.

- `User`, `UserInput`, `Saved`: appear in [Capability Handles](../authoring/capability-handles.md)'s
    illustrative `saveUser` example
- `arbitrary.user`, `arbitrary.bytes`, `gen.user`: placeholder generator
    references in property-test snippets
- `linearizability`:
    a settled helper name for a higher-layer family; owning
    documentation defines the package home and concept-level semantics, but
    this index does not own their full signatures

Browser benchmarks use ordinary `benchmark`/`workload` authoring with browser
runtime and measurement strategies; no separate `browserBenchmark` helper is
part of the desired API.

## Benchmark HTML Reporting

`BenchmarkHtmlReporterOptions`, `BenchmarkHtmlReporterSinks`, and
`createBenchmarkHtmlReporter` are exported by the benchmark HTML leaf package
and the standard reporters subpath. `ChartedPerformanceBaselineAdapter`,
`PerformanceMetricComparison`, `PerformanceMetricReference`, and
`PerformanceMetricScale` are exported by the baselines package.

Canonical contracts: [Benchmark HTML Rendering](../architecture/reporters.md#benchmark-html-rendering)
and [Retained Reporting Evidence](../authoring/benchmarking.md#retained-reporting-evidence).

## Cold Module Imports And Benchmark Timelines

Both benchmark authoring surfaces export `moduleBenchmark`, `ModuleMeasure`,
`ModuleImportRequest`, and `MeasuredModuleImport`. `context.measure(request)` of a module
benchmark imports one module per sample.

`BenchmarkTimelinePolicy` bounds retained events. `BenchmarkTimeline` exposes synchronous
markers and spans that preserve callback return types. `BenchmarkTimelineEvent`,
`BenchmarkTimelineEvidence`, and `BenchmarkTimelineReport` describe saved observations;
`readBenchmarkTimeline(result, test)` reads an owned timeline attachment.

Canonical usage: [Benchmarking](../authoring/benchmarking.md#cold-imports-and-timelines).

## Corpus Operations

The runner exports `inspectCorpus(request: CorpusRequest)`,
`promoteWitness(request: CorpusWriteRequest)`, and
`migrateCorpus(request: CorpusWriteRequest)`.

`CorpusSource` selects a witness path or a cache entry by path and entry ID.
`CorpusCodec` selects built-in decoding or an explicit codec module and export.
Requests supply `cwd` explicitly. `CorpusInspection` contains decoded diagnostic
previews, complete witness payloads, and cache compatibility diagnostics.
`CorpusWriteRequest` adds a destination and an awaited `beforeWrite` callback
receiving source and output inspections. `CorpusWriteResult` identifies the created
file and its inspected entry. `CorpusOperationError.code()` distinguishes source,
selection, codec, preview-delivery, destination, and filesystem failures.

Canonical: [Property Corpus](./cli.md#property-corpus).

`@overkill-dev/run/property-codec` exposes `defineCodec`, `capturePropertyInput`,
`decodePropertyInput`, `migratePropertyInput`, and `PropertyCodecError` for shared
lossless input serialization. Property authoring continues to expose `defineCodec`
through `@overkill-dev/property`.

### Property witness replay requests

`ReplayWitnessRequest` and `ReplayWitnessCommand` are exported by
`@overkill-dev/run`. The request contains a witness `path`, nullable `profile`
for unique-profile inference, `seed`, `capture`, `record`, and `timingCollection`.
The command combines that request with `RunCommand`'s `config`, `cwd`, and `engine`.
`orchestrator.replayWitness(command, options)` returns `RunnerResult`;
`replayWitnessWithReporterDelivery` returns `RunReporterDeliveryResult`.
Both accept explicit `RunInvocationOptions`, including `signal` and `timing`.
Replay facts carry `propertyReplay: PropertyWitnessFile`; historical ordinary
facts omit it. Runtime replay errors use runner-error subtype `witness-replay`.

## Shared Baselines

Shared baseline contracts and pure identity, planning, and inventory operations are
exported by `@overkill-dev/baselines` and `@overkill-dev/test/baselines`.
See [the baseline package](../../../source/packages/baselines/readme.md) for signatures and compatibility.

## Model-Based Testing

`@overkill-dev/model` exports `model`, `modelScenario`, `ModelDefinition`,
`ModelScenarioDefinition`, `ModelMachine`, and `ModelTransition`.
`model` returns a property-family `TestCase`; `modelScenario` returns
`PropertyInvocation<readonly Operation[]>`. Machine transitions distinguish
`{ kind: 'enabled', state }` from `{ kind: 'disabled' }`.

Canonical: [Model-Based Testing Resolution](../authoring/higher-test-layers.md#model-based-testing-resolution).
See [the model package](../../../source/packages/model/readme.md) for authoring and lifecycle behavior.

## Differential Testing

Canonical: [Differential Testing Resolution](../authoring/higher-test-layers.md#differential-testing-resolution).

- `differential<Input, Output>(definition): PropertyBody<Input>`
- `DifferentialDefinition<Input, Output>`: implementations and required check
- `DifferentialImplementation<Input, Output>`: name and input/signal run callback
- `DifferentialOutcome<Output>`: returned value or thrown unknown error
- `DifferentialObservation<Input, Output>`: name, actual input, and outcome
- `DifferentialObservations<Input, Output>`: readonly tuple of at least two observations
- `isTestControlError(error: unknown): boolean`: engine-owned control-error classifier

## Linearizability Checking

`@overkill-dev/linearizability` exports `checkLinearizability` and the
`LinearizabilityOutcome`, `LinearizabilityObservation`, `LinearizabilityEvent`,
`LinearizabilityTransition`, `LinearizabilityModel`, `LinearizabilityRequest`, and
`LinearizabilityResult` types. Transitions reuse `ModelTransition` and add
explicit alternative states. Requests require a history, model, work budget,
and abort signal. Results distinguish linearizable, not-linearizable, and
inconclusive outcomes.

Canonical: [Linearizability Checking Resolution](../authoring/higher-test-layers.md#linearizability-checking-resolution).

`linearizability<State, Operation, Output, System>(definition)` returns
`PropertyBody<LinearizabilityProgram<Operation>>`. `LinearizabilityProgram` is a
readonly array of readonly operation lanes. `LinearizabilityDefinition` supplies
`model`, positive safe-integer `maxWork`, `create(sample)`, and
`run(operation, system, signal)`. Property samples expose
`inconclusive(reason: string): never` for trial-local inconclusive termination.

## Browser Runtimes

`@overkill-dev/browser` exports `definePlaywrightRuntime`, `BrowserEngine`,
`PlaywrightRuntime`, and `PlaywrightRuntimeInput`. The factory returns a `RuntimeDefinition` whose
resources are Playwright's native `context` and `page`, and adds an `engine`
dimension. `appGuards` accepts only `'off'` until app guards exist. The optional
`defaultTimeout` limits Playwright's actions and the page checks.
`inPageModules` maps public module names to their in-page editions.

`@overkill-dev/browser/playwright` exports `onPage` and the types `PageChecks`,
`WaitingCheck`, `WaitLimits`, and `ExpectedAttribute`. Each member of `onPage` takes
an optional `{ timeout }` and returns an assertion reference for a Playwright `Locator`:

```ts
type WaitLimits = { readonly timeout?: number | undefined; };
type WaitingCheck<Expected extends readonly unknown[]> = (
    limits?: WaitLimits
) => CompositeAssertionReference<[locator: Locator, ...expected: Expected]>;
```

`@overkill-dev/browser/in-page` exports `createTestPlanFromTestFiles`,
`runPageTest`, `RunPageTest`, `PageTestRequest`, `PageTestResult`, `LeakCheck`,
and `LeakDiagnostics` for harness code inside a page.

Canonical: [Browser Modes](../authoring/higher-test-layers.md#browser-modes).
See [the browser package](../../../source/packages/browser/readme.md) for authoring and lifetimes.

## Content Snapshot Assertions

```ts
type SnapshotAssertions = typeof import('@overkill-dev/baselines').snapshot;
```

The same references are exported from `@overkill-dev/test/baselines`.
`text` accepts `(name: string, actual: string)`, `value` accepts JSON data,
and `bytes` accepts `(name: string, actual: Uint8Array)`. Use them through
`await scope.assert(reference, name, actual)` in an integration profile with
`baselines.snapshots: true`. Each call is one assertion boundary.

Canonical: [Built-In Content Snapshot Authoring](../authoring/baselines-and-snapshots.md#built-in-content-snapshot-authoring).
