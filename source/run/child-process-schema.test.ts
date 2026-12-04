import { suite, test, type TestScope } from '@overkill-dev/test';

import { runResultFactory } from '../test-support/run-result-factory.ts';
import { createDefaultWorkId } from '../engine/identity.ts';
import { reporterEventSchema } from './reporter-event-schema.ts';
import { executionCommandFields } from './run-command-schema.ts';
import { collectedFamilyMetadataSchema, familyValueSchema } from './family-transport-schema.ts';
import { childProcessEnvelope, envelopeMessage } from './child-process-protocol.ts';
import { supervisedChildMessageSchema } from './supervised-child-message-schema.ts';

import type { SupervisedChildMessage } from './supervised-protocol.ts';

const definitionLocations = [ { kind: 'unknown' } ] as const;
function decode(
    message: unknown
): SupervisedChildMessage | null {
    return envelopeMessage(childProcessEnvelope('run', message), 'run', supervisedChildMessageSchema);
}
export const testNode = suite('child process payload schemas', [
    test('preserves legacy family transport normalization', function (scope) {
        const array = Object.assign([ 1 ], { extra: true });
        const input = {
            entry: Object.fromEntries<unknown>([ [ '__proto__', { ignored: true } ], [ 'own', 1 ] ]),
            array
        };
        scope.assert.deepEqual<unknown, unknown>(familyValueSchema.parse(input), {
            entry: { own: 1 },
            array: [ 1 ]
        });
        scope.assert.throws(function rejectNegativeZero() {
            familyValueSchema.parse({ value: -0 });
        }, { message: 'Family settings require lossless, acyclic JSON.' });
        return scope.assert.collect();
    }),

    test('decodes an encoded analysis collection with the same frozen facts', function (scope) {
        const collection = '{"inputs":[{"__proto__":{"ignored":true},"value":42}]}';
        const decoded = decode({ kind: 'analysis-collected-json', collection });
        const expected = { inputs: [ { value: 42 } ] };
        scope.assert.deepEqual<unknown, unknown>(decoded, decode({ kind: 'analysis-collected', collection: expected }));
        scope.assert.deepEqual<unknown, unknown>(decoded, { kind: 'analysis-collected', collection: expected });
        const facts = decoded?.kind === 'analysis-collected' ? decoded.collection : null;
        scope.assert.true(Object.isFrozen(facts));
        return scope.assert.collect();
    }),

    test('rejects invalid numbers and excessive depth in encoded analysis collections', function (scope) {
        const nested = `${'['.repeat(66)}0${']'.repeat(66)}`;
        for (const collection of [ '1e1000', '[-0]', nested, '{' ]) {
            scope.assert.throws(function rejectCollection() {
                decode({ kind: 'analysis-collected-json', collection });
            }, { message: 'Invalid child-process IPC payload.' });
        }
        return scope.assert.collect();
    }),

    test('known envelopes reject unrecognized fields before payload validation', function (scope) {
        scope.assert.throws(function invalidEnvelope() {
            envelopeMessage(
                {
                    ...childProcessEnvelope('run', { kind: 'result', result: runResultFactory.build() }),
                    unexpected: true
                },
                'run',
                supervisedChildMessageSchema
            );
        }, { message: 'Invalid child-process IPC payload.' });
        return scope.assert.collect();
    }),

    test(
        'legacy collected cases retain suite identity and receive a default work identity',
        function (scope: TestScope) {
            const annotations = { ownership: [], tags: [] };
            const controls = { capture: null, duplicateExecution: null, timeoutMilliseconds: null };
            const file = {
                file: 'legacy.test.ts',
                cases: [ {
                    benchmark: null,
                    workloadParameters: null,
                    annotations,
                    controls,
                    definitionLocations,
                    params: null,
                    resourceAttachments: { directResources: [], resourceGraph: [], runtimeGraphs: [] },
                    suitePath: [ { title: 'suite', definitionLocations } ],
                    testFamily: null,
                    title: 'case'
                } ]
            };
            const message = decode({
                kind: 'collected',
                runnerErrors: [],
                collectedPlan: {
                    defined: 1,
                    discoveredFiles: [ file ],
                    files: [ file ],
                    orphans: [],
                    root: { title: 'root', annotations, controls }
                }
            });
            scope.assert.equal(message?.kind, 'collected');
            if (message?.kind === 'collected') {
                const work = message.collectedPlan.files[0]?.cases[0]?.workId;
                scope.require.defined(work);
                scope.assert.deepEqual(
                    work,
                    createDefaultWorkId({ file: file.file, params: null, suite: [ 'suite' ], title: 'case' })
                );
            }
            return scope.assert.collect();
        }
    ),

    test('restores shared compiler preparation in collected family evidence', function (scope) {
        const preparation = {
            id: 'analysis',
            version: '1',
            settings: { project: 'tsconfig.json' },
            preparation: [ 'source.ts' ]
        };
        const facts = { ...preparation, collection: null };
        const definition = {
            id: preparation.id,
            version: preparation.version,
            settings: preparation.settings,
            checkpoint: { catalog: [ 'selected' ], preparation: 'family-facts' },
            definitionLocationCapture: 'enabled',
            processModel: 'supervised-process',
            projectRoot: '/project',
            selection: null,
            source: { kind: 'config-file', configPath: '/project/overkill.config.ts', profile: 'analysis' }
        };
        const restored = collectedFamilyMetadataSchema.parse({ definition, facts });
        scope.assert.deepEqual<unknown, unknown>(restored.definition.checkpoint, {
            catalog: [ 'selected' ],
            preparation
        });
        scope.assert.deepEqual(restored.facts, facts);
        return scope.assert.collect();
    }),

    test('command roots preserve explicit annotation and control values', function (scope) {
        const root = {
            title: 'root',
            annotations: { ownership: [ 'team' ], tags: [ 'tag' ] },
            controls: { capture: 'buffered', duplicateExecution: 'idempotent', timeoutMilliseconds: 10 }
        };
        scope.assert.deepEqual(executionCommandFields.root.parse(root), root);
        scope.assert.deepEqual(
            executionCommandFields.root.parse({ title: 'root', annotations: {}, controls: {} }),
            { title: 'root', annotations: {}, controls: {} }
        );
        scope.assert.false(
            executionCommandFields
                .root
                .safeParse({ ...root, controls: { ...root.controls, capture: 'invalid' } })
                .success
        );
        return scope.assert.collect();
    }),
    test('retains executable variants and rejects incomplete live identity', function (scope) {
        const caseId = { file: null, params: null, suite: [], title: 'variant' };
        const workId = {
            case: caseId,
            runtimes: [],
            workload: { name: 'large', params: {} },
            familyVariant: { family: 'analysis', key: 'compiler-a' }
        };
        const event = { attempt: 0, case: caseId, workId, definitionLocations, kind: 'test-start', suitePath: [] };
        scope.assert.deepEqual(reporterEventSchema.parse(event), { ...event, case: { ...caseId, suite: [] } });
        scope.assert.false(reporterEventSchema.safeParse({ ...event, attempt: -1 }).success);
        scope.assert.false(reporterEventSchema.safeParse({ ...event, attempt: 0.5 }).success);
        const { familyVariant, ...incomplete } = workId;
        scope.assert.false(reporterEventSchema.safeParse({ ...event, workId: incomplete }).success);
        scope.assert.deepEqual(familyVariant, { family: 'analysis', key: 'compiler-a' });
        return scope.assert.collect();
    }),
    test('preserves assertion contract failures in reporter events', function (scope) {
        const caseId = { file: null, params: null, suite: [], title: 'borrowed assertion' };
        const event = {
            artifacts: [],
            attempt: 0,
            benchmark: null,
            case: caseId,
            completion: 'final',
            definitionLocations,
            durationMicroseconds: 0,
            kind: 'test-end',
            outcome: {
                kind: 'fail',
                failures: [ {
                    actual: 'foreign-owner',
                    code: 'invalid-returned-builder-assertion',
                    expected: 'recorded builder assertion from this context',
                    kind: 'test-contract',
                    summary: 'A recorded builder assertion belongs to a different assertion context.'
                } ]
            },
            property: null,
            suitePath: [],
            verdict: 'fail',
            workId: createDefaultWorkId(caseId)
        };
        const outcomes = [ event.outcome, {
            kind: 'fail',
            failures: [ {
                actual: { path: 'return[0].check', reason: 'unsupported check' },
                code: 'invalid-assertion-protocol',
                expected: 'valid assertion protocol data',
                kind: 'test-contract',
                summary: 'Invalid assertion protocol.'
            } ]
        } ];
        for (const outcome of outcomes) {
            const serialized = JSON.stringify({ ...event, outcome });
            const received: unknown = JSON.parse(serialized);
            scope.assert.deepEqual(reporterEventSchema.parse(received), received);
        }
        return scope.assert.collect();
    }),
    test('rejects reporter events without executable identity', function (scope) {
        const caseId = { file: null, params: null, suite: [], title: 'missing identity' };
        scope.assert.false(
            reporterEventSchema
                .safeParse({
                    attempt: 0,
                    case: caseId,
                    definitionLocations,
                    kind: 'test-start',
                    suitePath: []
                })
                .success
        );
        return scope.assert.collect();
    }),

    test('rejects a malformed nested process usage sample before narrowing', function (scope) {
        scope.assert.throws(function () {
            return decode({
                kind: 'sample',
                sample: {
                    activeResourceCount: 0,
                    activeResourceTypes: [],
                    capturedAtMicroseconds: 0,
                    javaScriptEngineHeapBytes: 0,
                    residentSetBytes: 'invalid'
                }
            });
        }, { message: 'Invalid child-process IPC payload.' });
        return scope.assert.collect();
    }),
    test(
        'validates serialized assertion results and rejects malformed nested case identities',
        function (scope) {
            const result = runResultFactory.build({
                perTest: [ {
                    outcome: { kind: 'fail', checks: [ { actual: { child: [ 1 ] }, expected: { child: [ 2 ] } } ] },
                    verdict: 'fail'
                } ]
            });
            const serialized = JSON.stringify({ kind: 'result', result });
            const received: unknown = JSON.parse(serialized);
            scope.assert.equal(decode(received)?.kind, 'result');
            scope.assert.throws(function () {
                return decode({
                    kind: 'result',
                    result: {
                        ...result,
                        perTest: [ {
                            ...result.perTest[0],
                            id: { file: null, params: null, suite: 'invalid', title: 'case' }
                        } ]
                    }
                });
            }, { message: 'Invalid child-process IPC payload.' });
            return scope.assert.collect();
        }
    )
]);
