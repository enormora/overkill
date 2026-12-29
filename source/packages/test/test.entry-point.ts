import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export {
    defineBodyReference
} from '../engine/test-backbone.entry-point.ts';
export type {
    BodyReference
} from '../engine/test-backbone.entry-point.ts';
export { matches } from '../doubles/doubles.entry-point.ts';
export type { ArgumentMatcher } from '../doubles/doubles.entry-point.ts';
export {
    defineMacro,
    defineParameterizedTestBody,
    skippedTest,
    suite,
    table,
    test
} from '../../authoring/test-node-authoring.ts';
export { createTestFacade, runIfMain } from './host-test-facade.ts';
export type { TestFacade } from './test-authoring.ts';
export type {
    RunIfMain,
    RunIfMainOptions,
    RunIfMainRootOptions
} from './authoring-test-data.ts';
export type {
    ParameterizedTestScope,
    TableDefinition,
    TableTestBody
} from './table-authoring.ts';

export { defineHarness } from './harness-authoring.ts';
export type {
    DefinedHarness,
    ExactHarnessOverrides,
    HarnessOverrides,
    HarnessPartFactories,
    HarnessPartFactory,
    HarnessParts
} from './harness-authoring.ts';
export {
    createTranscript,
    recordAsyncSink,
    recordSink,
    transcriptUsage
} from './interaction-transcript.ts';
export type {
    AsyncDisposableTranscript,
    DisposableTranscript,
    Transcript,
    TranscriptEntry,
    TranscriptView,
    TranscriptUsageAssertions
} from './interaction-transcript.ts';

export {
    doubleUsage,
    rule,
    testAsyncDisposable,
    testAsyncIterable,
    testAsyncIterator,
    testDisposable,
    testDouble,
    testIterable,
    testIterator
} from '../doubles/doubles.entry-point.ts';
export type {
    AsyncDisposableConfiguration,
    AsyncIterableConfiguration,
    AsyncIteratorConfiguration,
    AsyncIteratorSource,
    DisposableConfiguration,
    DoubleCall,
    DoubleConstruction,
    DoubleHistory,
    DoubleInteraction,
    DoubleInvocation,
    DoubleIteratorEvent,
    DoubleIteratorReturnEvent,
    DoubleIteratorThrowEvent,
    DoubleIteratorYieldEvent,
    DoubleResult,
    DoubleReturnedResult,
    DoubleThrownResult,
    DoubleUsageAssertions,
    ProtocolMethodConfiguration,
    RuleFactory,
    SyncIterableConfiguration,
    SyncIteratorConfiguration,
    SyncIteratorSource,
    TestAsyncDisposable,
    TestAsyncDisposableFactory,
    TestAsyncIterable,
    TestAsyncIterableFactory,
    TestAsyncIterator,
    TestAsyncIteratorFactory,
    TestDisposable,
    TestDisposableFactory,
    TestDouble,
    TestDoubleFactory,
    TestIterable,
    TestIterableFactory,
    TestIterator,
    TestIteratorFactory
} from '../doubles/doubles.entry-point.ts';

export type {
    AuthoringAnnotations,
    AuthoringControls,
    TestFacadeDefinition
} from './authoring-test-data.ts';

export type {
    InFlightTask,
    Suite,
    Table,
    TestBody,
    TestCase,
    TestFamilyId,
    TestNode,
    TestRandom,
    TestScope,
    TestScopeAssertContext
} from '../engine/test-backbone.entry-point.ts';
export type {
    OutputRenderer,
    Reporter,
    TestFamily
} from '../engine/engine.entry-point.ts';
