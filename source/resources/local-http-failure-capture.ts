import { createFailureArtifactStream, type FailureArtifactStream } from '../attachments/failure-artifact-stream.ts';
import { currentAttachmentLimits } from '../attachments/attachment-context.ts';
import {
    currentResourceFailureContext,
    attemptFailureContext,
    transcriptAttempt
} from '../attachments/resource-failure-context.ts';
import {
    type HttpTranscript,
    type TranscriptScope,
    boundHttpInteraction,
    observeTranscriptEntries,
    httpTranscriptArtifactEntry
} from '../packages/simulation/transcript.entry-point.ts';
import { defaultAttachmentLimits } from '../test-backbone/runtime-attachment.ts';

type HttpEvidenceEntry = Parameters<typeof httpTranscriptArtifactEntry>[0];

export function currentHttpEvidenceBodyBytes(): number {
    return currentAttachmentLimits()?.maxTranscriptBodyBytes ?? defaultAttachmentLimits.maxTranscriptBodyBytes;
}

function boundHttpEvidence(entry: HttpEvidenceEntry, maximumBodyBytes: number): HttpEvidenceEntry {
    return entry[0] === 'http' ? [ 'http', boundHttpInteraction(entry[1], maximumBodyBytes) ] : entry;
}

export type HttpFailureCapture = { readonly close: () => Promise<void>; };
export function observeHttpFailureArtifacts(name: string, view: HttpTranscript<unknown>): HttpFailureCapture | null {
    const currentContext = currentResourceFailureContext();
    if (currentContext === null) {
        return null;
    }
    const failureContext = currentContext;
    const maximumBodyBytes = currentHttpEvidenceBodyBytes();
    const streams = new Map<TranscriptScope | null, FailureArtifactStream>();
    let failure: Error | null = null;
    function appendEntry(
        entry: HttpEvidenceEntry,
        scope: TranscriptScope | null
    ): void {
        const identity = transcriptAttempt(scope);
        const owner = identity === null ? failureContext : attemptFailureContext(name, identity.work, identity.attempt);
        const stream = streams.get(scope) ??
            createFailureArtifactStream(owner, 'instrumented', 'http-transcript', 'application/x-ndjson');
        if (stream === null) {
            return;
        }
        streams.set(scope, stream);
        const evidence = httpTranscriptArtifactEntry(boundHttpEvidence(entry, maximumBodyBytes));
        stream.write(`${JSON.stringify(evidence)}\n`);
    }
    const stop = observeTranscriptEntries(view, function captureEntry(entry, scope) {
        try {
            appendEntry(entry, scope);
        } catch (error: unknown) {
            failure = new Error('HTTP transcript capture failed.', { cause: error });
        }
    });
    return {
        async close() {
            stop();
            await Promise.all(Array.from(streams.values(), async function closeHttpCapture(stream) {
                return stream.close();
            }));
            if (failure !== null) {
                throw failure;
            }
        }
    };
}
