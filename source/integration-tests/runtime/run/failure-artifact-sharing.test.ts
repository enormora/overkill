import path from 'node:path';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test, type TestScope } from '@overkill-dev/test';

import { attachmentFixture, attachmentWork as work } from '../../../test-support/attachment-fixture.ts';
import { defaultAttachmentLimits } from '../../../test-backbone/runtime-attachment.ts';
import { runWithAttachmentContext } from '../../../attachments/attachment-context.ts';
import {
    runWithResourceFailureContext,
    type currentResourceFailureContext,
    createTranscriptAttemptScope,
    transcriptAttempt
} from '../../../attachments/resource-failure-context.ts';
import {
    type createFailureArtifactStream,
    closeAttemptFailureStreams
} from '../../../attachments/failure-artifact-stream.ts';
import { createHttpTranscriptRecorder } from '../../../transcript/http-transcript.ts';
import type { runWithTranscriptScope } from '../../../transcript/transcript-store.ts';

type FailureContextCopy = {
    readonly currentResourceFailureContext: typeof currentResourceFailureContext;
    readonly createTranscriptAttemptScope: typeof createTranscriptAttemptScope;
    readonly transcriptAttempt: typeof transcriptAttempt;
};
type StreamCopy = { readonly createFailureArtifactStream: typeof createFailureArtifactStream; };
type TranscriptCopy = { readonly runWithTranscriptScope: typeof runWithTranscriptScope; };
function isFailureContextCopy(value: unknown): value is FailureContextCopy {
    return typeof value === 'object' && value !== null &&
        [ 'currentResourceFailureContext', 'createTranscriptAttemptScope', 'transcriptAttempt' ].every(
            function callable(name) {
                return typeof Reflect.get(value, name) === 'function';
            }
        );
}
function isStreamCopy(value: unknown): value is StreamCopy {
    return typeof value === 'object' && value !== null &&
        typeof Reflect.get(value, 'createFailureArtifactStream') === 'function';
}
function isTranscriptCopy(value: unknown): value is TranscriptCopy {
    return typeof value === 'object' && value !== null &&
        typeof Reflect.get(value, 'runWithTranscriptScope') === 'function';
}
async function copyModule(sourcePath: string): Promise<unknown> {
    const moduleUrl = new URL(`${sourcePath}${path.extname(import.meta.url)}?isolated-copy`, import.meta.url);
    return await import(moduleUrl.href);
}
async function copiedFailureContext(): Promise<FailureContextCopy> {
    const copy = await copyModule('../../../attachments/resource-failure-context');
    if (!isFailureContextCopy(copy)) {
        throw new Error('Expected resource failure context exports.');
    }
    return copy;
}
const assertAttemptScope = defineCompositeAssertion({
    name: 'attempt scope',
    assert(check, identity: ReturnType<typeof transcriptAttempt>, index: number) {
        if (identity === null) {
            return check.defined(identity);
        }
        return check.group([ check.deepEqual(identity, { work, attempt: { index } }) ]);
    }
});

export const testNode = suite('Failure artifact sharing', [
    test('copied resource packages share owner context and attempt scope identities', async function (scope) {
        const copy = await copiedFailureContext();
        const context = { name: 'service', condition: { kind: 'attempt', work, attempt: { index: 0 } } } as const;
        const originalScope = createTranscriptAttemptScope(work, { index: 0 });
        const copiedScope = copy.createTranscriptAttemptScope(work, { index: 1 });
        scope.assert(assertAttemptScope, copy.transcriptAttempt(originalScope), 0);
        scope.assert(assertAttemptScope, transcriptAttempt(copiedScope), 1);
        await runWithResourceFailureContext(context, async function shareContext() {
            scope.assert.equal(copy.currentResourceFailureContext(), context);
        });
        scope.assert.equal(copy.currentResourceFailureContext(), null);

        return scope.assert.collect();
    }),
    test('attempt cleanup drains streams created by a copied package', async function (scope: TestScope) {
        const copy = await copyModule('../../../attachments/failure-artifact-stream');
        if (!isStreamCopy(copy)) {
            throw new Error('Expected failure stream exports.');
        }
        const fixture = await attachmentFixture(scope.cleanup, defaultAttachmentLimits);
        await runWithAttachmentContext(fixture.execution.context, async function shareRun() {
            await fixture.execution.runAttempt(work, { index: 0 }, async function captureCopiedOutput() {
                const stream = copy.createFailureArtifactStream(
                    { name: 'service', condition: { kind: 'attempt', work, attempt: { index: 0 } } },
                    'boundary-captured',
                    'stdout',
                    'text/plain'
                );
                scope.require.defined(stream);
                stream.write('copied package');
                await closeAttemptFailureStreams(work, { index: 0 });
            });
        });
        const artifact = fixture.store.artifacts()[0];
        scope.require.defined(artifact);
        scope.assert.partialDeepEqual(artifact.payload.content, {
            kind: 'text',
            text: 'copied package',
            completion: { kind: 'complete' }
        });

        return scope.assert.collect();
    }),
    test('copied transcript packages preserve attempt isolation', async function (scope) {
        const copy = await copyModule('../../../transcript/transcript-store');
        if (!isTranscriptCopy(copy)) {
            throw new Error('Expected transcript scope exports.');
        }
        const recorder = createHttpTranscriptRecorder();
        const first = createTranscriptAttemptScope(work, { index: 0 });
        await copy.runWithTranscriptScope(first, async function captureFirstAttempt() {
            scope.assert.equal(recorder.currentScope(), first);
            recorder.recordCaptureError('custom', 'first', recorder.currentScope());
        });
        await copy.runWithTranscriptScope(
            createTranscriptAttemptScope(work, { index: 1 }),
            async function separateRetry() {
                scope.assert.equal(recorder.transcript.entryCount, 0);
            }
        );
        await copy.runWithTranscriptScope(null, async function assertCopiedLifetimeEvidence() {
            scope.assert.equal(recorder.transcript.entryCount, 1);
        });

        return scope.assert.collect();
    })
]);
