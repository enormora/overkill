import { suite, table, test } from '@overkill-dev/test';

import { workIdentityKey } from '../engine/identity.ts';
import { completedHistoryRecord, historyTimestamp, historyWork } from '../test-support/history-record-fixture.ts';
import { facts } from '../test-support/run-record-session-fixture.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { recordedRunResult } from './run-record-result.ts';
import { renderRunInspection } from './run-inspection-rendering.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';
import type { WholeRunInspection as RunInspection, RunInspectionArtifact } from './run-inspection-types.ts';

type DetailedInspection = Extract<RunInspection, { readonly kind: 'detailed'; }>;

function createDetailedInspection(result: DetailedInspection['result']): DetailedInspection {
    return {
        kind: 'detailed',
        recordKind: 'single',
        runId: 'recorded',
        status: 'completed',
        startedAt: historyTimestamp,
        facts,
        identities: [ historyWork ],
        lineage: null,
        failureFollowUp: [],
        result,
        artifacts: []
    };
}

function captureOutput(index: number | null, text: string, truncated: boolean): RunInspectionArtifact {
    const artifact: RunRecordArtifact = {
        source: 'native',
        id: {
            subtype: 'log-capture',
            runtimes: historyWork.runtimes,
            familyVariant: historyWork.familyVariant,
            workload: historyWork.workload,
            sequence: 0,
            ...index === null
                ? { scope: { kind: 'run' }, attempt: null }
                : {
                    scope: {
                        kind: 'case',
                        case: historyWork.case,
                        confidence: 'active-case',
                        activeCases: [ historyWork.case ]
                    },
                    attempt: { index }
                }
        },
        payload: {
            kind: 'captured-output',
            stream: 'stdout',
            capture: 'automatic',
            completeness: 'best-effort',
            byteLength: Buffer.byteLength(text),
            capturedAtMicroseconds: 1,
            truncated,
            text
        }
    };
    return { artifact, availability: 'available', files: [] };
}

type AttachmentContent = Extract<RunRecordArtifact['payload'], { readonly kind: 'runtime-attachment'; }>['content'];
function captureAttachment(content: AttachmentContent): RunInspectionArtifact {
    return {
        artifact: {
            source: 'native',
            id: {
                subtype: 'attachment',
                runtimes: [],
                familyVariant: null,
                workload: null,
                sequence: 0,
                scope: { kind: 'run' },
                attempt: null
            },
            payload: {
                kind: 'runtime-attachment',
                name: 'capture',
                mediaType: 'text/plain',
                capture: 'opt-in',
                producer: { kind: 'case' },
                capturedAtMicroseconds: 1,
                content
            }
        },
        availability: content.kind === 'omitted' ? 'not-recorded' : 'available',
        files: content.kind === 'file' ? [ { path: content.path, availability: 'available' } ] : []
    };
}

function createRetriedResult(): DetailedInspection['result'] {
    const recorded = recordedRunResult(runResultFactory.build({
        perTest: [
            { workId: historyWork, id: historyWork.case, outcome: { kind: 'pass' } },
            {
                workId: historyWork,
                id: historyWork.case,
                outcome: { kind: 'fail', checks: [ { summary: 'Retained mismatch' } ] }
            }
        ],
        runnerErrors: [
            { message: 'run problem' },
            {
                message: 'work problem',
                attributedTo: historyWork.case,
                attributedToWork: historyWork,
                attributedToAttempt: { index: 0 }
            }
        ]
    }));
    const [ passed, failed ] = recorded.perTest;
    if (passed === undefined || failed === undefined) {
        throw new Error('Expected both retained outcomes.');
    }
    const passingAttempt = { ...passed.attempts[0], attempt: { index: 1 } };
    return { ...recorded, perTest: [ { ...passed, attempts: [ failed.attempts[0], passingAttempt ] }, failed ] };
}

export const testNode = suite('retained run preview', [
    test('retains failed retries and run output while omitting known passing output', function (scope) {
        const run = createDetailedInspection(createRetriedResult());
        const output = renderRunInspection({
            ...run,
            artifacts: [
                captureOutput(null, 'run capture', false),
                captureOutput(0, 'failed\noutput\u{1B}[0m', true),
                captureOutput(1, 'hidden passing output', false)
            ]
        })
            .join('\n');
        const key = workIdentityKey(historyWork);
        for (
            const evidence of [
                `fail ${key} attempt 0`,
                'Retained mismatch',
                `stdout [${key} attempt 0] (capture truncated) failed\noutput\\x1b[0m`,
                'stdout [run] run capture',
                '1 passing or skipped output entries omitted from preview.',
                'runner error [run] run problem',
                `runner error [${key} attempt 0] work problem`
            ]
        ) {
            scope.assert.includes(output, evidence);
        }
        scope.assert.false(output.includes('hidden passing output'));
        return scope.assert.collect();
    }),
    test('reserves space for exact group totals after the diagnostic preview fills', function (scope) {
        const result = recordedRunResult(runResultFactory.build({
            perTest: Array.from({ length: 110 }, function (_entry, index) {
                return {
                    outcome: { kind: 'fail', checks: [ { summary: 'Repeated retained failure' } ] },
                    workId: { ...historyWork, case: { ...historyWork.case, title: `work ${index}` } }
                };
            })
        }));
        const output = renderRunInspection(createDetailedInspection(result));
        const total = output.find(function (line) {
            return line.startsWith('Repeated diagnostic: ');
        });
        scope.assert.true(total?.includes('occurrences=110 omitted-members=107'));
        scope.assert.deepEqual([ total?.includes('work 2'), total?.includes('work 3') ], [ true, false ]);
        scope.assert.equal(
            output
                .filter(function (line) {
                    return line.includes(': Repeated retained failure');
                })
                .length,
            2
        );
        scope.assert.true(output.length <= 100);
        scope.assert.true(Buffer.byteLength(output.join('\n')) <= 32_768);
        scope.assert.equal(output.at(-1), 'Additional evidence omitted from preview.');
        return scope.assert.collect();
    }),
    test('reports retained file paths and attachment completeness independently', function (scope) {
        const output = renderRunInspection({
            ...createDetailedInspection(recordedRunResult(runResultFactory.build({}))),
            artifacts: [
                captureAttachment({
                    kind: 'file',
                    path: 'retained.log',
                    byteLength: 3,
                    completion: { kind: 'incomplete', reason: 'interrupted' }
                }),
                captureAttachment({ kind: 'omitted', reason: 'byte-limit', limit: 3 }),
                captureAttachment({ kind: 'text', text: 'ok', byteLength: 2, completion: { kind: 'complete' } }),
                captureAttachment({ kind: 'json', value: true, byteLength: 4 })
            ]
        });
        scope.assert.deepEqual(output.slice(-5), [
            'artifact attachment [run] available (incomplete: interrupted)',
            '  retained.log (available)',
            'artifact attachment [run] not-recorded (byte-limit)',
            'artifact attachment [run] available',
            'artifact attachment [run] available'
        ]);
        return scope.assert.collect();
    }),
    test('describes compact, summary-only, and interrupted evidence', function (scope) {
        const record = completedHistoryRecord('recorded');
        const interrupted = renderRunInspection({
            ...createDetailedInspection(null),
            facts: null,
            status: 'interrupted'
        });
        const compact = renderRunInspection({
            kind: 'compact',
            recordKind: 'single',
            runId: record.id,
            status: record.status,
            startedAt: record.startedAt,
            detailAvailability: 'pruned',
            result: record.result,
            facts: record.facts
        });
        const summary = renderRunInspection({
            kind: 'summary',
            runId: record.id,
            detailAvailability: 'unavailable',
            summary: {
                id: record.id,
                status: 'passed',
                startedAt: record.startedAt,
                profile: 'unit',
                testFamily: 'microtest',
                durationMicroseconds: 100,
                replayable: false
            }
        });
        scope.assert.equal(interrupted.at(-1), 'No result was recorded.');
        scope.assert.equal(compact.at(-1), 'Detailed evidence: pruned.');
        scope.assert.deepEqual(summary.slice(-2), [ 'Duration 100 us', 'Detailed evidence: unavailable.' ]);
        return scope.assert.collect();
    }),
    table({
        title: 'marks evidence beyond preview limits',
        cases: [
            { label: 'entry limit', count: 100, text: 'recorded line' },
            { label: 'byte limit', count: 1, text: 'π'.repeat(20_000) }
        ],
        caseTitle(input) {
            return input.label;
        },
        test(scope) {
            const { count, text } = scope.parameters;
            const artifacts = Array.from({ length: count }, function () {
                return captureOutput(null, text, false);
            });
            const run = createDetailedInspection(recordedRunResult(runResultFactory.build({})));
            const output = renderRunInspection({ ...run, artifacts });
            scope.assert.equal(output.at(-1), 'Additional evidence omitted from preview.');
            scope.assert.true(output.length <= 100);
            scope.assert.true(Buffer.byteLength(output.join('\n')) <= 32_768);
            return scope.assert.collect();
        }
    })
]);
