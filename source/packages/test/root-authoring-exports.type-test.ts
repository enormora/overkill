import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type {
    doubleUsage as leafDoubleUsage,
    rule as leafRule,
    testAsyncDisposable as leafTestAsyncDisposable,
    testAsyncIterable as leafTestAsyncIterable,
    testAsyncIterator as leafTestAsyncIterator,
    testDisposable as leafTestDisposable,
    testDouble as leafTestDouble,
    testIterable as leafTestIterable,
    testIterator as leafTestIterator,
    AsyncDisposableConfiguration as LeafAsyncDisposableConfiguration,
    DisposableConfiguration as LeafDisposableConfiguration,
    TestAsyncDisposable as LeafTestAsyncDisposable,
    TestDisposable as LeafTestDisposable,
    AsyncIterableConfiguration as LeafAsyncIterableConfiguration,
    AsyncIteratorConfiguration as LeafAsyncIteratorConfiguration,
    AsyncIteratorSource as LeafAsyncIteratorSource,
    SyncIterableConfiguration as LeafSyncIterableConfiguration,
    SyncIteratorConfiguration as LeafSyncIteratorConfiguration,
    SyncIteratorSource as LeafSyncIteratorSource,
    TestAsyncIterable as LeafTestAsyncIterable,
    TestAsyncIterator as LeafTestAsyncIterator,
    TestIterable as LeafTestIterable,
    TestIterator as LeafTestIterator,
    DoubleCall as LeafDoubleCall,
    DoubleConstruction as LeafDoubleConstruction,
    DoubleInteraction as LeafDoubleInteraction,
    DoubleIteratorEvent as LeafDoubleIteratorEvent,
    DoubleIteratorReturnEvent as LeafDoubleIteratorReturnEvent,
    DoubleIteratorThrowEvent as LeafDoubleIteratorThrowEvent,
    DoubleIteratorYieldEvent as LeafDoubleIteratorYieldEvent,
    DoubleResult as LeafDoubleResult,
    DoubleReturnedResult as LeafDoubleReturnedResult,
    DoubleThrownResult as LeafDoubleThrownResult,
    DoubleHistory as LeafDoubleHistory,
    TestDouble as LeafTestDouble,
    TestDoubleFactory as LeafTestDoubleFactory,
    DoubleInvocation as LeafDoubleInvocation,
    DoubleUsageAssertions as LeafDoubleUsageAssertions,
    ProtocolMethodConfiguration as LeafProtocolMethodConfiguration,
    TestAsyncDisposableFactory as LeafTestAsyncDisposableFactory,
    TestAsyncIterableFactory as LeafTestAsyncIterableFactory,
    TestAsyncIteratorFactory as LeafTestAsyncIteratorFactory,
    TestDisposableFactory as LeafTestDisposableFactory,
    TestIterableFactory as LeafTestIterableFactory,
    TestIteratorFactory as LeafTestIteratorFactory,
    RuleFactory as LeafRuleFactory
} from '../doubles/doubles.entry-point.ts';
import type { TestFamilyId as EngineTestFamily } from '../engine/engine.entry-point.ts';
import type {
    createTestFacade,
    createTranscript,
    defineHarness,
    defineMacro,
    defineParameterizedTestBody,
    doubleUsage,
    recordAsyncSink,
    recordSink,
    rule,
    runIfMain,
    skippedTest,
    table,
    testAsyncDisposable,
    testAsyncIterable,
    testAsyncIterator,
    testDisposable,
    testDouble,
    testIterable,
    testIterator,
    transcriptUsage,
    suite as suiteUnderTest,
    test as testUnderTest,
    AsyncDisposableConfiguration as RootAsyncDisposableConfiguration,
    DisposableConfiguration as RootDisposableConfiguration,
    TestAsyncDisposable as RootTestAsyncDisposable,
    TestDisposable as RootTestDisposable,
    AsyncIterableConfiguration as RootAsyncIterableConfiguration,
    AsyncIteratorConfiguration as RootAsyncIteratorConfiguration,
    AsyncIteratorSource as RootAsyncIteratorSource,
    SyncIterableConfiguration as RootSyncIterableConfiguration,
    SyncIteratorConfiguration as RootSyncIteratorConfiguration,
    SyncIteratorSource as RootSyncIteratorSource,
    TestAsyncIterable as RootTestAsyncIterable,
    TestAsyncIterator as RootTestAsyncIterator,
    TestIterable as RootTestIterable,
    TestIterator as RootTestIterator,
    DoubleCall as RootDoubleCall,
    DoubleConstruction as RootDoubleConstruction,
    DoubleInteraction as RootDoubleInteraction,
    DoubleIteratorEvent as RootDoubleIteratorEvent,
    DoubleIteratorReturnEvent as RootDoubleIteratorReturnEvent,
    DoubleIteratorThrowEvent as RootDoubleIteratorThrowEvent,
    DoubleIteratorYieldEvent as RootDoubleIteratorYieldEvent,
    DoubleResult as RootDoubleResult,
    DoubleReturnedResult as RootDoubleReturnedResult,
    DoubleThrownResult as RootDoubleThrownResult,
    DoubleHistory as RootDoubleHistory,
    TestDouble as RootTestDouble,
    TestDoubleFactory as RootTestDoubleFactory,
    DoubleInvocation as RootDoubleInvocation,
    DoubleUsageAssertions as RootDoubleUsageAssertions,
    ProtocolMethodConfiguration as RootProtocolMethodConfiguration,
    TestAsyncDisposableFactory as RootTestAsyncDisposableFactory,
    TestAsyncIterableFactory as RootTestAsyncIterableFactory,
    TestAsyncIteratorFactory as RootTestAsyncIteratorFactory,
    TestDisposableFactory as RootTestDisposableFactory,
    TestIterableFactory as RootTestIterableFactory,
    TestIteratorFactory as RootTestIteratorFactory,
    RuleFactory as RootRuleFactory,
    RunIfMain,
    TestFamilyId
} from './test.entry-point.ts';

type RootRuntimeExport = keyof {
    readonly createTestFacade: typeof createTestFacade;
    readonly createTranscript: typeof createTranscript;
    readonly defineHarness: typeof defineHarness;
    readonly defineMacro: typeof defineMacro;
    readonly defineParameterizedTestBody: typeof defineParameterizedTestBody;
    readonly doubleUsage: typeof doubleUsage;
    readonly recordAsyncSink: typeof recordAsyncSink;
    readonly recordSink: typeof recordSink;
    readonly rule: typeof rule;
    readonly runIfMain: typeof runIfMain;
    readonly skippedTest: typeof skippedTest;
    readonly suite: typeof suiteUnderTest;
    readonly table: typeof table;
    readonly test: typeof testUnderTest;
    readonly testAsyncDisposable: typeof testAsyncDisposable;
    readonly testAsyncIterable: typeof testAsyncIterable;
    readonly testAsyncIterator: typeof testAsyncIterator;
    readonly testDisposable: typeof testDisposable;
    readonly testDouble: typeof testDouble;
    readonly testIterable: typeof testIterable;
    readonly testIterator: typeof testIterator;
    readonly transcriptUsage: typeof transcriptUsage;
};
type RootDoublesTypes = {
    readonly asyncDisposableConfiguration: RootAsyncDisposableConfiguration;
    readonly asyncIterableConfiguration: RootAsyncIterableConfiguration<string, number, boolean>;
    readonly asyncIteratorConfiguration: RootAsyncIteratorConfiguration<string, number>;
    readonly asyncIteratorSource: RootAsyncIteratorSource<string, number>;
    readonly disposableConfiguration: RootDisposableConfiguration;
    readonly doubleCall: RootDoubleCall<readonly [string], number, boolean>;
    readonly doubleConstruction: RootDoubleConstruction<readonly [string], { readonly id: string; }>;
    readonly doubleHistory: RootDoubleHistory<() => string>;
    readonly doubleInteraction: RootDoubleInteraction;
    readonly doubleInvocation: RootDoubleInvocation<readonly [string]>;
    readonly doubleIteratorEvent: RootDoubleIteratorEvent;
    readonly doubleIteratorReturnEvent: RootDoubleIteratorReturnEvent;
    readonly doubleIteratorThrowEvent: RootDoubleIteratorThrowEvent;
    readonly doubleIteratorYieldEvent: RootDoubleIteratorYieldEvent;
    readonly doubleResult: RootDoubleResult<string>;
    readonly doubleReturnedResult: RootDoubleReturnedResult<string>;
    readonly doubleThrownResult: RootDoubleThrownResult;
    readonly doubleUsageAssertions: RootDoubleUsageAssertions;
    readonly protocolMethodConfiguration: RootProtocolMethodConfiguration<() => string>;
    readonly ruleFactory: RootRuleFactory;
    readonly syncIterableConfiguration: RootSyncIterableConfiguration<string, number, boolean>;
    readonly syncIteratorConfiguration: RootSyncIteratorConfiguration<string, number>;
    readonly syncIteratorSource: RootSyncIteratorSource<string, number>;
    readonly testAsyncDisposable: RootTestAsyncDisposable;
    readonly testAsyncDisposableFactory: RootTestAsyncDisposableFactory;
    readonly testAsyncIterable: RootTestAsyncIterable<string, number, boolean>;
    readonly testAsyncIterableFactory: RootTestAsyncIterableFactory;
    readonly testAsyncIterator: RootTestAsyncIterator<string, number, boolean>;
    readonly testAsyncIteratorFactory: RootTestAsyncIteratorFactory;
    readonly testDisposable: RootTestDisposable;
    readonly testDisposableFactory: RootTestDisposableFactory;
    readonly testDouble: RootTestDouble<() => string>;
    readonly testDoubleFactory: RootTestDoubleFactory;
    readonly testIterable: RootTestIterable<string, number, boolean>;
    readonly testIterableFactory: RootTestIterableFactory;
    readonly testIterator: RootTestIterator<string, number, boolean>;
    readonly testIteratorFactory: RootTestIteratorFactory;
};
type LeafDoublesTypes = {
    readonly asyncDisposableConfiguration: LeafAsyncDisposableConfiguration;
    readonly asyncIterableConfiguration: LeafAsyncIterableConfiguration<string, number, boolean>;
    readonly asyncIteratorConfiguration: LeafAsyncIteratorConfiguration<string, number>;
    readonly asyncIteratorSource: LeafAsyncIteratorSource<string, number>;
    readonly disposableConfiguration: LeafDisposableConfiguration;
    readonly doubleCall: LeafDoubleCall<readonly [string], number, boolean>;
    readonly doubleConstruction: LeafDoubleConstruction<readonly [string], { readonly id: string; }>;
    readonly doubleHistory: LeafDoubleHistory<() => string>;
    readonly doubleInteraction: LeafDoubleInteraction;
    readonly doubleInvocation: LeafDoubleInvocation<readonly [string]>;
    readonly doubleIteratorEvent: LeafDoubleIteratorEvent;
    readonly doubleIteratorReturnEvent: LeafDoubleIteratorReturnEvent;
    readonly doubleIteratorThrowEvent: LeafDoubleIteratorThrowEvent;
    readonly doubleIteratorYieldEvent: LeafDoubleIteratorYieldEvent;
    readonly doubleResult: LeafDoubleResult<string>;
    readonly doubleReturnedResult: LeafDoubleReturnedResult<string>;
    readonly doubleThrownResult: LeafDoubleThrownResult;
    readonly doubleUsageAssertions: LeafDoubleUsageAssertions;
    readonly protocolMethodConfiguration: LeafProtocolMethodConfiguration<() => string>;
    readonly ruleFactory: LeafRuleFactory;
    readonly syncIterableConfiguration: LeafSyncIterableConfiguration<string, number, boolean>;
    readonly syncIteratorConfiguration: LeafSyncIteratorConfiguration<string, number>;
    readonly syncIteratorSource: LeafSyncIteratorSource<string, number>;
    readonly testAsyncDisposable: LeafTestAsyncDisposable;
    readonly testAsyncDisposableFactory: LeafTestAsyncDisposableFactory;
    readonly testAsyncIterable: LeafTestAsyncIterable<string, number, boolean>;
    readonly testAsyncIterableFactory: LeafTestAsyncIterableFactory;
    readonly testAsyncIterator: LeafTestAsyncIterator<string, number, boolean>;
    readonly testAsyncIteratorFactory: LeafTestAsyncIteratorFactory;
    readonly testDisposable: LeafTestDisposable;
    readonly testDisposableFactory: LeafTestDisposableFactory;
    readonly testDouble: LeafTestDouble<() => string>;
    readonly testDoubleFactory: LeafTestDoubleFactory;
    readonly testIterable: LeafTestIterable<string, number, boolean>;
    readonly testIterableFactory: LeafTestIterableFactory;
    readonly testIterator: LeafTestIterator<string, number, boolean>;
    readonly testIteratorFactory: LeafTestIteratorFactory;
};

declare const createTestFacadeUnderTest: typeof createTestFacade;

export const testNode = suite('Root test authoring exports', [
    test('exposes root authoring names', function (scope) {
        scope.assert(types.equal<
            RootRuntimeExport,
            keyof {
                readonly createTestFacade: true;
                readonly createTranscript: true;
                readonly defineHarness: true;
                readonly defineMacro: true;
                readonly defineParameterizedTestBody: true;
                readonly doubleUsage: true;
                readonly recordAsyncSink: true;
                readonly recordSink: true;
                readonly rule: true;
                readonly runIfMain: true;
                readonly skippedTest: true;
                readonly suite: true;
                readonly table: true;
                readonly test: true;
                readonly testAsyncDisposable: true;
                readonly testAsyncIterable: true;
                readonly testAsyncIterator: true;
                readonly testDisposable: true;
                readonly testDouble: true;
                readonly testIterable: true;
                readonly testIterator: true;
                readonly transcriptUsage: true;
            }
        >());
        scope.assert(types.acceptsCall, function () {
            return createTestFacadeUnderTest();
        });
        scope.assert(types.acceptsCall, function () {
            return createTestFacadeUnderTest({});
        });
        scope.assert(types.equal<IsEqual<typeof runIfMain, RunIfMain>, true>());
        scope.assert(types.equal<IsEqual<TestFamilyId, EngineTestFamily>, true>());
        return scope.assert.collect();
    }),
    test('re-exports doubles values from the root facade', function (scope) {
        scope.assert(types.equal<IsEqual<typeof doubleUsage, typeof leafDoubleUsage>, true>());
        scope.assert(types.equal<IsEqual<typeof rule, typeof leafRule>, true>());
        scope.assert(types.equal<IsEqual<typeof testAsyncDisposable, typeof leafTestAsyncDisposable>, true>());
        scope.assert(types.equal<IsEqual<typeof testAsyncIterable, typeof leafTestAsyncIterable>, true>());
        scope.assert(types.equal<IsEqual<typeof testAsyncIterator, typeof leafTestAsyncIterator>, true>());
        scope.assert(types.equal<IsEqual<typeof testDisposable, typeof leafTestDisposable>, true>());
        scope.assert(types.equal<IsEqual<typeof testDouble, typeof leafTestDouble>, true>());
        scope.assert(types.equal<IsEqual<typeof testIterable, typeof leafTestIterable>, true>());
        scope.assert(types.equal<IsEqual<typeof testIterator, typeof leafTestIterator>, true>());
        return scope.assert.collect();
    }),
    test('re-exports doubles types from the root facade', function (scope) {
        scope.assert(types.equal<IsEqual<RootDoublesTypes, LeafDoublesTypes>, true>());
        return scope.assert.collect();
    })
]);
