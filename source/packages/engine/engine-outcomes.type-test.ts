import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import { type IsAssignable, isEqualTo } from '../../test-support/type-relations.ts';
import {
    CaseRunnerError,
    type isCaseRunnerError,
    type hasAttachedResourceDescriptors,
    type CaseId,
    type CaseRunnerErrorOptions,
    type Diff,
    type DiffPathSegment,
    type FailedCheck,
    type FailedCompositeCheck,
    type FailedForeignCheck,
    type FailedLeafCheck,
    type NonEmptyReadonlyArray,
    type PerTestResult,
    type ReporterEvent,
    type ResolvableSourceLocation,
    type RunnerError,
    type SerializationTruncation,
    type SerializedValue,
    type TestAnnotations,
    type WorkId,
    type TestAnnotationsInput,
    type TestControls,
    type TestControlsInput,
    type TestFailure,
    type TestFamilyId,
    type TestBodyResourceAttachments,
    type TestOutcome
} from './engine.entry-point.ts';

type FailedCheckFixture = {
    readonly actual: { readonly kind: 'number'; readonly value: 1; };
    readonly diff: null;
    readonly expected: { readonly kind: 'undefined'; };
    readonly id: '1';
    readonly kind: 'leaf';
    readonly path: readonly [];
    readonly source: 'assert';
    readonly sourceLocations: readonly [
        { readonly column: null; readonly file: ''; readonly kind: 'known'; readonly line: null; }
    ];
    readonly summary: 'numbers differ';
};

type FailedCheckKeyByName = {
    readonly actual: true;
    readonly diff: true;
    readonly expected: true;
    readonly id: true;
    readonly kind: true;
    readonly path: true;
    readonly source: true;
    readonly sourceLocations: true;
    readonly summary: true;
};

type FailedLeafCheckKey = keyof FailedCheckKeyByName;

type FailedCompositeCheckKeyByName = FailedCheckKeyByName & {
    readonly children: true;
};

type FailedCompositeCheckKey = keyof FailedCompositeCheckKeyByName;

type FailedForeignCheckKeyByName = FailedCheckKeyByName & {
    readonly error: true;
    readonly label: true;
};

type FailedForeignCheckKey = keyof FailedForeignCheckKeyByName;

declare const caseId: CaseId;
declare const workId: WorkId;
declare const unknownValue: unknown;

type CaseIdFixture = {
    readonly file: null;
    readonly params: null;
    readonly suite: readonly ['suite'];
    readonly title: 'case';
};
type TestStartReporterEvent = Extract<ReporterEvent, { readonly kind: 'test-start'; }>;
type SuiteStartReporterEvent = Extract<ReporterEvent, { readonly kind: 'suite-start'; }>;

export const testNode = suite('engine outcomes and data', [
    suite('TestOutcome', [
        test('exports resource descriptor attachment predicates', function (scope) {
            scope.assert(types.equal<
                IsEqual<
                    typeof hasAttachedResourceDescriptors,
                    (attachments: TestBodyResourceAttachments) => boolean
                >,
                true
            >());
            return scope.assert.collect();
        }),
        test('exports case runner error markers', function (scope) {
            const error = new CaseRunnerError('Fixture failed.', {
                cause: unknownValue,
                subtype: 'fixture'
            });

            scope.assert(types.equal<
                IsEqual<CaseRunnerErrorOptions, {
                    readonly cause: unknown;
                    readonly subtype: RunnerError['subtype'];
                }>,
                true
            >());
            scope.assert(types.equal<IsEqual<typeof error, CaseRunnerError>, true>());
            const inferredResult2 = isEqualTo<RunnerError>()(error.runnerError(caseId, workId));
            scope.assert(types.equal<typeof inferredResult2, true>());
            scope.assert(
                types.equal<IsEqual<typeof isCaseRunnerError, (value: unknown) => value is CaseRunnerError>, true>()
            );
            return scope.assert.collect();
        }),
        test('accepts public outcome shapes', function (scope) {
            scope.assert(types.equal<IsAssignable<{ readonly kind: 'pass'; }, TestOutcome>, true>());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly failures: readonly [
                        {
                            readonly checks: readonly [FailedCheckFixture];
                            readonly kind: 'assertion';
                        }
                    ];
                    readonly kind: 'fail';
                }, TestOutcome>,
                true
            >());
            scope.assert(
                types.equal<IsAssignable<{ readonly kind: 'skip'; readonly reason: 'filtered'; }, TestOutcome>, true>()
            );
            scope.assert(types.equal<
                IsAssignable<{
                    readonly kind: 'inconclusive';
                    readonly reason: 'adapter lost result';
                }, TestOutcome>,
                true
            >());
            return scope.assert.collect();
        }),
        test('rejects mixed public outcome shapes', function (scope) {
            scope.assert(types.equal<
                IsAssignable<{
                    readonly checks: readonly [];
                    readonly kind: 'pass';
                }, TestOutcome>,
                false
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly kind: 'pass';
                    readonly reason: null;
                }, TestOutcome>,
                false
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly checks: readonly [FailedCheckFixture];
                    readonly kind: 'skip';
                    readonly reason: 'filtered';
                }, TestOutcome>,
                false
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly checks: readonly [FailedCheckFixture];
                    readonly kind: 'inconclusive';
                    readonly reason: 'adapter lost result';
                }, TestOutcome>,
                false
            >());
            scope.assert(types.equal<IsAssignable<{ readonly kind: 'fail'; }, TestOutcome>, false>());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly checks: readonly [FailedCheckFixture];
                    readonly kind: 'fail';
                    readonly reason: null;
                }, TestOutcome>,
                false
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly failures: readonly [];
                    readonly kind: 'fail';
                }, TestOutcome>,
                false
            >());
            scope.assert(types.equal<IsAssignable<{ readonly kind: 'skip'; }, TestOutcome>, false>());
            scope.assert(types.equal<IsAssignable<{ readonly kind: 'inconclusive'; }, TestOutcome>, false>());
            return scope.assert.collect();
        }),
        test('exposes structured failed check diagnostics', function (scope) {
            scope.assert(types.equal<keyof FailedCheck, keyof FailedCheckKeyByName>());
            scope.assert(types.equal<IsEqual<keyof FailedLeafCheck, FailedLeafCheckKey>, true>());
            scope.assert(types.equal<IsEqual<keyof FailedCompositeCheck, FailedCompositeCheckKey>, true>());
            scope.assert(types.equal<IsEqual<keyof FailedForeignCheck, FailedForeignCheckKey>, true>());
            scope.assert(types.equal<IsEqual<FailedCheck['actual'], SerializedValue>, true>());
            scope.assert(types.equal<IsEqual<FailedCheck['expected'], SerializedValue>, true>());
            scope.assert(types.equal<IsEqual<FailedCheck['diff'], Diff | null>, true>());
            scope.assert(types.equal<IsEqual<FailedCheck['path'], readonly DiffPathSegment[]>, true>());
            return scope.assert.collect();
        }),
        test('exports serialized value and diff contracts', function (scope) {
            scope.assert(
                types.equal<IsAssignable<{ readonly kind: 'number'; readonly value: '-0'; }, SerializedValue>, true>()
            );
            scope.assert(types.equal<
                IsAssignable<{
                    readonly kind: 'string';
                    readonly truncation: SerializationTruncation | null;
                    readonly value: 'value';
                }, SerializedValue>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly key: { readonly kind: 'string'; readonly value: 'name'; };
                    readonly kind: 'property';
                }, DiffPathSegment>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly key: { readonly kind: 'number'; readonly value: 1; };
                    readonly kind: 'map-value';
                }, DiffPathSegment>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly actual: 'actual';
                    readonly expected: 'expected';
                    readonly hunks: readonly [];
                    readonly kind: 'string';
                }, Diff>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly kind: 'binary';
                    readonly actualHash: 'hash';
                    readonly actualSize: 1;
                    readonly expectedHash: 'hash';
                    readonly expectedSize: 1;
                    readonly ranges: readonly [];
                }, Diff>,
                true
            >());
            return scope.assert.collect();
        }),
        test('accepts public test failure shapes', function (scope) {
            scope.assert(types.equal<
                IsAssignable<{
                    readonly checks: readonly [FailedCheckFixture];
                    readonly kind: 'assertion';
                }, TestFailure>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly error: {
                        readonly message: 'boom';
                        readonly name: 'Error';
                        readonly stack: null;
                        readonly thrown: unknown;
                    };
                    readonly kind: 'body-error';
                }, TestFailure>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly actual: 1;
                    readonly code: 'plan-mismatch';
                    readonly expected: '2';
                    readonly kind: 'test-contract';
                    readonly summary: 'Assertion plan count did not match.';
                }, TestFailure>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly error: {
                        readonly message: 'cleanup failed';
                        readonly name: 'Error';
                        readonly stack: null;
                        readonly thrown: unknown;
                    };
                    readonly kind: 'cleanup-error';
                }, TestFailure>,
                true
            >());
            return scope.assert.collect();
        })
    ]),
    suite('Test Data', [
        test('exposes authored and resolved test data shapes', function (scope) {
            scope.assert(types.equal<
                IsAssignable<{
                    readonly ownership: readonly ['@team'];
                    readonly tags: readonly ['fast'];
                }, TestAnnotationsInput>,
                true
            >());
            scope.assert(types.equal<
                IsAssignable<{
                    readonly capture: 'buffered';
                    readonly duplicateExecution: 'idempotent';
                    readonly timeoutMilliseconds: number;
                }, TestControlsInput>,
                true
            >());
            scope.assert(types.equal<
                IsEqual<TestAnnotations, {
                    readonly ownership: readonly string[];
                    readonly tags: readonly string[];
                }>,
                true
            >());
            scope.assert(types.equal<
                IsEqual<TestControls, {
                    readonly capture: 'buffered' | 'live' | null;
                    readonly duplicateExecution: 'forbidden' | 'idempotent' | null;
                    readonly timeoutMilliseconds: number | null;
                }>,
                true
            >());
            scope.assert(types.equal<TestFamilyId, string>());
            return scope.assert.collect();
        })
    ]),
    types.table({
        title: 'CaseId',
        cases: [
            {
                title: 'accepts structured public identity shapes',
                assertions: [
                    types.equal<IsAssignable<CaseIdFixture, CaseId>, true>(),
                    types.equal<IsEqual<PerTestResult['id'], CaseId>, true>(),
                    types.equal<IsEqual<TestStartReporterEvent['case'], CaseId>, true>(),
                    types.equal<
                        IsEqual<
                            SuiteStartReporterEvent['suitePath'],
                            readonly {
                                readonly definitionLocations: NonEmptyReadonlyArray<ResolvableSourceLocation>;
                                readonly title: string;
                            }[]
                        >,
                        true
                    >(),
                    types.equal<IsEqual<RunnerError['attributedTo'], CaseId | null>, true>()
                ]
            },
            {
                title: 'requires explicit nullable identity fields',
                assertions: [
                    types.equal<
                        IsAssignable<{
                            readonly suite: readonly ['suite'];
                            readonly title: 'case';
                        }, CaseId>,
                        false
                    >(),
                    types.equal<
                        IsAssignable<{
                            readonly file: null;
                            readonly suite: readonly ['suite'];
                            readonly title: 'case';
                        }, CaseId>,
                        false
                    >()
                ]
            }
        ]
    })
]);
