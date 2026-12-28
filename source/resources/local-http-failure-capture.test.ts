import { suite, table, test, type TestScope } from '@overkill-dev/test';

import { runWithTranscriptScope } from '../transcript/transcript-store.ts';

import { defaultAttachmentLimits } from '../test-backbone/runtime-attachment.ts';
import { inlineAttachmentFixture, attachmentWork as work } from '../test-support/attachment-fixture.ts';
import { runWithAttachmentExecution } from '../run/resource-lifecycle-state.ts';
import { runWithResourceFailureContext } from '../attachments/resource-failure-context.ts';
import { completeHttpBody, createHttpTranscriptRecorder, type HttpInteraction } from '../transcript/http-transcript.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { observeHttpFailureArtifacts } from './local-http-failure-capture.ts';

installNodePlatform();

const context = { name: 'service', condition: { kind: 'attempt', work, attempt: { index: 0 } } } as const;
function invalidInteraction(): HttpInteraction<null> {
    return {
        context: null,
        sequence: 0,
        outcome: { kind: 'incomplete', reason: 'resource-disposed' },
        request: {
            body: { kind: 'absent' },
            headers: [],
            method: 'GET',
            get url(): string {
                throw new Error('URL unavailable');
            }
        }
    };
}

function postedText(text: string): HttpInteraction<null> {
    return {
        context: null,
        sequence: 0,
        outcome: { kind: 'incomplete', reason: 'resource-disposed' },
        request: {
            body: completeHttpBody(Buffer.from(text)),
            headers: [],
            method: 'POST',
            url: 'https://service.test/'
        }
    };
}

export const testNode = suite('Local HTTP failure capture', [
    test(
        'unknown transcript scopes retain shared resource attribution despite an active case',
        async function (scope: TestScope) {
            const fixture = inlineAttachmentFixture(defaultAttachmentLimits, [ work ]);
            const lifetime = {
                name: 'service',
                condition: { kind: 'resource', resource: 'service', boundary: 'shared' }
            } as const;
            await runWithAttachmentExecution(fixture.execution, async function ownedRun() {
                await fixture.execution.runAttempt(work, { index: 0 }, async function activeAttempt() {
                    await runWithResourceFailureContext(lifetime, async function captureUncorrelatedHttp() {
                        const recorder = createHttpTranscriptRecorder<null>();
                        const capture = observeHttpFailureArtifacts('service', recorder.transcript);
                        scope.require.defined(capture);
                        recorder.recordCaptureError('custom', 'manual scope', { manual: true });
                        await capture.close();
                    });
                });
            });
            scope.assert.equal(fixture.store.artifacts().length, 1);
            scope.assert.equal(fixture.store.artifacts()[0]?.id.scope.kind, 'run');

            return scope.assert.collect();
        }
    ),
    test(
        'HTTP serialization errors surface when capture closes and stop observation',
        async function (scope: TestScope) {
            const fixture = inlineAttachmentFixture(defaultAttachmentLimits, [ work ]);
            await runWithAttachmentExecution(fixture.execution, async function ownedRun() {
                await fixture.execution.runAttempt(work, { index: 0 }, async function failingTranscript() {
                    await runWithResourceFailureContext(context, async function captureHttp() {
                        const recorder = createHttpTranscriptRecorder<null>();
                        const capture = observeHttpFailureArtifacts('service', recorder.transcript);
                        scope.require.defined(capture);
                        recorder.record(invalidInteraction(), null);
                        await scope.assert.rejects(capture.close, { message: 'HTTP transcript capture failed.' });
                        recorder.recordCaptureError('custom', 'after disposal', null);
                    });
                });
            });
            scope.assert.deepEqual(fixture.store.artifacts(), []);

            return scope.assert.collect();
        }
    ),
    test('HTTP capture diagnostics append to the same bounded stream', async function (scope: TestScope) {
        const fixture = inlineAttachmentFixture(defaultAttachmentLimits, [ work ]);
        await runWithAttachmentExecution(fixture.execution, async function ownedRun() {
            await fixture.execution.runAttempt(work, { index: 0 }, async function captureTranscript() {
                await runWithResourceFailureContext(context, async function captureHttp() {
                    const recorder = createHttpTranscriptRecorder<null>();
                    const capture = observeHttpFailureArtifacts('service', recorder.transcript);
                    scope.require.defined(capture);
                    recorder.recordCaptureError('custom', 'first', null);
                    recorder.recordCaptureError('custom', 'second', null);
                    await capture.close();
                });
            });
        });
        const artifact = fixture.store.artifacts()[0];
        scope.require.defined(artifact);
        if (artifact.payload.content.kind !== 'text') {
            throw new Error('Expected HTTP transcript text.');
        }
        scope.assert.equal(
            artifact.payload.content.text,
            '["capture-error",{"message":"first","source":"custom"}]\n["capture-error",{"message":"second","source":"custom"}]\n'
        );

        return scope.assert.collect();
    }),
    table({
        title: 'bounds saved bodies by the attachment policy',
        cases: [
            { maxTranscriptBodyBytes: 4, body: { kind: 'truncated', bytes: 'Ym9keQ==', originalByteLength: 9 } },
            { maxTranscriptBodyBytes: 9, body: { kind: 'complete', bytes: 'Ym9keSB0ZXh0' } }
        ],
        async test(scope) {
            const { maxTranscriptBodyBytes, body } = scope.parameters;
            const limits = { ...defaultAttachmentLimits, maxTranscriptBodyBytes };
            const fixture = inlineAttachmentFixture(limits, [ work ]);
            await runWithAttachmentExecution(fixture.execution, async function ownedRun() {
                await fixture.execution.runAttempt(work, { index: 0 }, async function captureTranscript() {
                    await runWithResourceFailureContext(context, async function captureHttp() {
                        const recorder = createHttpTranscriptRecorder<null>();
                        const capture = observeHttpFailureArtifacts('service', recorder.transcript);
                        recorder.record(postedText('body text'), null);
                        await capture?.close();
                    });
                });
            });
            const content = fixture.store.artifacts()[0]?.payload.content;
            const entry: unknown = JSON.parse(content?.kind === 'text' ? content.text : '[]');
            scope.assert.partialDeepEqual(entry, [ 'http', { request: { body: { ...body, encoding: 'base64' } } } ]);
            return scope.assert.collect();
        }
    }),
    test('unmanaged transcript observation records no failure artifacts', async function (scope: TestScope) {
        const recorder = createHttpTranscriptRecorder<null>();
        await runWithResourceFailureContext(context, async function unmanagedCapture() {
            const capture = observeHttpFailureArtifacts('service', recorder.transcript);
            scope.require.defined(capture);
            recorder.recordCaptureError('custom', 'outside runner', null);
            await capture.close();
        });
        await runWithTranscriptScope(null, async function assertUnmanagedEvidence() {
            scope.assert.equal(recorder.transcript.entryCount, 1);
        });
        return scope.assert.collect();
    })
]);
