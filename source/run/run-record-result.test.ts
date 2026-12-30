import { suite, test } from '@overkill-dev/test';

import { lateAssertionDiagnostic } from '../test-backbone/assertion-lifetime.ts';
import { completedHistoryRecord, historyWork } from '../test-support/history-record-fixture.ts';
import { canonicalJson } from '../canonical-identity.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';

import type { RunResult, TestOutcome } from '../packages/engine/engine.entry-point.ts';
import { compactRunRecord } from './compact-run-record.ts';
import { historyRecordSchema, type HistoryRecord } from './history-record.ts';
import type { RunRecordResult } from './run-record-types.ts';
import {
    recordedRunResult,
    serializeRunDiagnostics,
    parseSerializedRunDiagnostics,
    type SerializedRunDiagnostics
} from './run-record-result.ts';

function opaqueFailure(): TestOutcome {
    const thrown = new Map<string, unknown>();
    thrown.set('self', thrown);
    thrown.set('seed', 42n);
    const error = { message: 'Failure', name: 'Error', stack: null, thrown };
    return {
        kind: 'fail',
        failures: [
            {
                kind: 'assertion',
                checks: [ {
                    kind: 'composite',
                    actual: { kind: 'null' },
                    expected: { kind: 'null' },
                    diff: null,
                    id: 'composite',
                    path: [],
                    source: 'assert',
                    sourceLocations: [ { kind: 'unknown' } ],
                    summary: 'foreign failure',
                    children: [ {
                        kind: 'foreign',
                        actual: { kind: 'null' },
                        expected: { kind: 'null' },
                        diff: null,
                        id: 'foreign',
                        path: [],
                        source: 'assert',
                        sourceLocations: [ { kind: 'unknown' } ],
                        summary: 'foreign failure',
                        error,
                        label: 'foreign'
                    } ]
                } ]
            },
            { error, kind: 'body-error' },
            { error, kind: 'cleanup-error' },
            {
                actual: 42n,
                code: 'invalid-plan',
                expected: 'valid plan',
                kind: 'test-contract',
                summary: 'Invalid plan'
            },
            {
                actual: { path: 'return[0].children[0]', reason: 'structural cycle' },
                code: 'invalid-assertion-protocol',
                expected: 'valid assertion protocol data',
                kind: 'test-contract',
                summary: 'Invalid assertion protocol.'
            },
            { deadlineMilliseconds: 1, elapsedMilliseconds: 2, kind: 'timeout' }
        ]
    };
}

function resultWithOpaqueEvidence(): RunResult {
    const result = runResultFactory.build({ perTest: [ { outcome: { kind: 'pass' } } ] });
    const [ testResult ] = result.perTest;
    if (testResult === undefined) {
        throw new Error('Evidence fixture requires one test.');
    }
    const outcome = opaqueFailure();
    return {
        ...result,
        perTest: [
            {
                ...testResult,
                definitionLocations: [ function () {
                    return { kind: 'known', file: 'case.test.ts', line: 1, column: 1 };
                } ],
                attempts: [ {
                    property: null,
                    benchmark: null,
                    attempt: { index: 0 },
                    durationMicroseconds: 1,
                    outcome,
                    verdict: 'fail'
                } ],
                outcome
            },
            { ...testResult, outcome: null }
        ],
        runnerErrors: [ {
            attributedToAttempt: null,
            attributedTo: null,
            cause: new Map([ [ 'seed', 42n ] ]),
            diagnostics: [],
            message: 'Opaque cause',
            subtype: 'crash'
        } ],
        artifacts: [ {
            id: {
                familyVariant: null,
                attempt: null,
                runtimes: [],
                scope: { kind: 'run' },
                sequence: 1,
                subtype: 'hedged-conflict',
                workload: null
            },
            payload: {
                authoritative: {
                    attachments: [],
                    attempts: [ {
                        property: null,
                        benchmark: null,
                        attempt: { index: 0 },
                        durationMicroseconds: 1,
                        outcome,
                        verdict: 'fail'
                    } ],
                    outcome,
                    verdict: 'fail'
                },
                conflicting: {
                    attachments: [],
                    attempts: [ {
                        property: null,
                        benchmark: null,
                        attempt: { index: 0 },
                        durationMicroseconds: 1,
                        outcome: null,
                        verdict: 'crashed'
                    } ],
                    outcome: null,
                    verdict: 'crashed'
                },
                kind: 'hedged-conflict',
                work: testResult.workId
            },
            source: 'native'
        }, {
            id: {
                familyVariant: null,
                attempt: null,
                runtimes: [],
                scope: { kind: 'run' },
                sequence: 2,
                subtype: 'log-capture',
                workload: null
            },
            payload: {
                capture: 'automatic',
                completeness: 'best-effort',
                byteLength: 3,
                capturedAtMicroseconds: 0,
                kind: 'captured-output',
                stream: 'stdout',
                text: 'log',
                truncated: false
            },
            source: 'native'
        } ]
    };
}

const recordedCyclicFailure = {
    kind: 'body-error',
    error: {
        thrown: {
            kind: 'map',
            entries: [
                { key: { value: 'self' }, value: { kind: 'circular', reference: 1 } },
                { key: { value: 'seed' }, value: { kind: 'bigint', value: '42' } }
            ]
        }
    }
};
const recordedBigintFailure = { code: 'invalid-plan', actual: { kind: 'bigint', value: '42' } };

type RecordedOutcome = SerializedRunDiagnostics['perTest'][number]['outcome'] | undefined;

function recordedFailure(outcome: RecordedOutcome, index: number): unknown {
    return outcome?.kind === 'fail' ? outcome.failures[index] : null;
}

function authoritativeOutcome(result: RunRecordResult): RecordedOutcome {
    const payload = result.artifacts[0]?.payload;
    return payload?.kind === 'hedged-conflict' ? payload.authoritative.outcome : null;
}

type RetainedLateAssertion = {
    readonly detailed: HistoryRecord;
    readonly compact: HistoryRecord;
    readonly runnerErrors: SerializedRunDiagnostics['runnerErrors'];
};

function retainedLateAssertion(): RetainedLateAssertion {
    const origin = { case: historyWork.case, work: historyWork, attempt: { index: 1 }, trial: null };
    const diagnostic = lateAssertionDiagnostic({
        kind: 'late-assertion-activity',
        origin,
        operation: 'record an assertion',
        closure: 'settled'
    }, 'Late assertion');
    const run = runResultFactory.build();
    const { runnerErrors } = serializeRunDiagnostics({ ...run, runnerErrors: [ diagnostic ] });
    const original = completedHistoryRecord('late-assertion');
    const detailed = historyRecordSchema.parse(JSON.parse(canonicalJson({
        ...original,
        result: { ...original.result, status: 'failed', runnerErrors }
    })));
    const parsedContent: unknown = JSON.parse(canonicalJson(compactRunRecord(detailed)));
    const compact = historyRecordSchema.parse(parsedContent);

    return { detailed, compact, runnerErrors };
}

export const testNode = suite('Run record result', [
    test('retains late assertion attribution in detailed and compact records', function (scope) {
        const { detailed, compact, runnerErrors } = retainedLateAssertion();
        scope.assert.deepEqual<unknown, unknown>(detailed.result?.runnerErrors, runnerErrors);
        scope.assert.deepEqual<unknown, unknown>(compact.result?.runnerErrors, runnerErrors);
        scope.assert.equal(compact.result?.perTest[0]?.verdict, 'pass');
        scope.assert.equal(compact.result?.status, 'failed');
        return scope.assert.collect();
    }),
    test('round trips bounded diagnostic evidence without serializing it twice', function (scope) {
        const live = resultWithOpaqueEvidence();
        const diagnostics = serializeRunDiagnostics(live);
        const encoded = JSON.stringify(diagnostics);
        const restored = parseSerializedRunDiagnostics(JSON.parse(encoded));
        scope.assert.equal(JSON.stringify(restored), encoded);
        scope.assert.partialDeepEqual<unknown, unknown>(recordedFailure(diagnostics.perTest[0]?.outcome, 4), {
            code: 'invalid-assertion-protocol',
            actual: {
                kind: 'object',
                entries: [
                    { key: { value: 'path' }, value: { value: 'return[0].children[0]' } },
                    { key: { value: 'reason' }, value: { value: 'structural cycle' } }
                ]
            }
        });
        scope.assert.deepEqual<unknown, unknown>(diagnostics.perTest[0]?.definitionLocations, [
            { kind: 'known', file: 'case.test.ts', line: 1, column: 1 }
        ]);
        scope.assert.equal(typeof live.perTest[0]?.definitionLocations[0], 'function');
        scope.assert.throws(function rejectRawCause() {
            parseSerializedRunDiagnostics({
                ...diagnostics,
                runnerErrors: [ {
                    attributedToAttempt: null,
                    attributedTo: null,
                    attributedToWork: null,
                    cause: 42,
                    diagnostics: [],
                    message: 'raw cause',
                    subtype: 'crash'
                } ]
            });
        }, { name: 'ZodError' });
        return scope.assert.collect();
    }),
    test(
        'projects cyclic and bigint diagnostics without changing live outcomes or artifact identities',
        function (scope) {
            const live = resultWithOpaqueEvidence();
            const recorded = recordedRunResult(live);
            scope.assert.partialDeepEqual<unknown, unknown>(
                recordedFailure(recorded.perTest[0]?.outcome, 1),
                recordedCyclicFailure
            );
            scope.assert.partialDeepEqual<unknown, unknown>(
                recordedFailure(recorded.perTest[0]?.outcome, 3),
                recordedBigintFailure
            );
            scope.assert.equal(recorded.perTest[1]?.outcome, null);
            scope.assert.deepEqual(
                recorded.artifacts.map(function identity(artifact) {
                    return artifact.id;
                }),
                live.artifacts.map(function identity(artifact) {
                    return artifact.id;
                })
            );
            scope.assert.equal(recorded.artifacts[1], live.artifacts[1]);
            scope.assert.equal(live.perTest[0]?.outcome?.kind, 'fail');
            return scope.assert.collect();
        }
    ),
    test('serializes opaque attempt histories without mutating live evidence', function (scope) {
        const live = resultWithOpaqueEvidence();
        const recorded = recordedRunResult(live);
        scope.assert.partialDeepEqual<unknown, unknown>(
            recordedFailure(recorded.perTest[0]?.attempts[0].outcome, 3),
            recordedBigintFailure
        );
        scope.assert.partialDeepEqual<unknown, unknown>(
            recordedFailure(authoritativeOutcome(recorded), 1),
            recordedCyclicFailure
        );
        scope.assert.equal(live.perTest[0]?.attempts[0].outcome?.kind, 'fail');
        return scope.assert.collect();
    })
]);
