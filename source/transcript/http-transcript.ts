import {
    createTranscriptStore,
    currentTranscriptScope,
    type TranscriptEntry as SharedTranscriptEntry,
    type TranscriptScope as SharedTranscriptScope,
    type TranscriptStore,
    type TranscriptView as SharedTranscriptView
} from './transcript-store.ts';

export type TranscriptEntry = SharedTranscriptEntry;
export type TranscriptScope = SharedTranscriptScope;
export type TranscriptView<Entry extends TranscriptEntry = TranscriptEntry> = SharedTranscriptView<Entry>;

export const httpTranscriptBodyByteLimit = Number('16384');

type CompleteHttpBody = { readonly bytes: Uint8Array; readonly kind: 'complete'; };
type TruncatedHttpBody = {
    readonly bytes: Uint8Array;
    readonly kind: 'truncated';
    readonly originalByteLength: number;
};
type AbsentHttpBody = { readonly kind: 'absent'; };
type UnavailableHttpBody = {
    readonly kind: 'unavailable';
    readonly reason: 'body-not-observed' | 'transport-does-not-expose-body';
};

export type RecordedHttpBody = AbsentHttpBody | CompleteHttpBody | TruncatedHttpBody | UnavailableHttpBody;

export type HttpHeadersSnapshot = readonly (readonly [name: string, value: string])[];

export type HttpRequestSnapshot = {
    readonly body: RecordedHttpBody;
    readonly headers: HttpHeadersSnapshot;
    readonly method: string;
    readonly url: string;
};

export type HttpResponseSnapshot = {
    readonly body: RecordedHttpBody;
    readonly headers: HttpHeadersSnapshot;
    readonly status: number;
    readonly statusText: string;
};

export type RecordedHttpError = {
    readonly message: string;
    readonly name: string;
};

type HttpErrorOutcome = { readonly error: RecordedHttpError; readonly kind: 'error'; };
type HttpIncompleteOutcome = { readonly kind: 'incomplete'; readonly reason: 'resource-disposed'; };
type HttpResponseOutcome = { readonly kind: 'response'; readonly response: HttpResponseSnapshot; };

export type HttpInteractionOutcome = HttpErrorOutcome | HttpIncompleteOutcome | HttpResponseOutcome;

export type HttpInteraction<Context> = {
    readonly context: Context;
    readonly outcome: HttpInteractionOutcome;
    readonly request: HttpRequestSnapshot;
    readonly sequence: number;
};

export type HttpTranscriptEntry<Context = null> = readonly ['http', HttpInteraction<Context>];

export type TranscriptCaptureErrorEntry = readonly ['capture-error', {
    readonly message: string;
    readonly source: 'custom' | 'node-http' | 'undici';
}];

export type HttpTranscript<Context = null> = TranscriptView<
    HttpTranscriptEntry<Context> | TranscriptCaptureErrorEntry
>;

export type HttpTranscriptRecorder<Context> = {
    readonly currentScope: () => TranscriptScope | null;
    readonly nextSequence: () => number;
    readonly record: (interaction: HttpInteraction<Context>, scope: TranscriptScope | null) => void;
    readonly recordCaptureError: (
        source: TranscriptCaptureErrorEntry[1]['source'],
        error: unknown,
        scope: TranscriptScope | null
    ) => void;
    readonly transcript: HttpTranscript<Context>;
};

export function emptyTranscriptView<Entry extends TranscriptEntry = never>(): TranscriptView<Entry> {
    return createTranscriptStore<Entry>().view;
}

export function captureErrorHttpTranscript(error: unknown): HttpTranscript<never> {
    const store = createTranscriptStore<TranscriptCaptureErrorEntry>();

    store.record('capture-error', {
        message: error instanceof Error ? error.message : String(error),
        source: 'custom'
    });

    return store.view;
}

function exceedsBodyLimit(
    body: RecordedHttpBody,
    maximumBytes: number
): body is CompleteHttpBody | TruncatedHttpBody {
    return (body.kind === 'complete' || body.kind === 'truncated') && body.bytes.byteLength > maximumBytes;
}

export function boundHttpBody(body: RecordedHttpBody, maximumBytes: number): RecordedHttpBody {
    return exceedsBodyLimit(body, maximumBytes)
        ? {
            bytes: Uint8Array.from(body.bytes.subarray(0, maximumBytes)),
            kind: 'truncated',
            originalByteLength: body.kind === 'truncated' ? body.originalByteLength : body.bytes.byteLength
        }
        : body;
}

function boundHttpOutcome(outcome: HttpInteractionOutcome, maximumBytes: number): HttpInteractionOutcome {
    return outcome.kind === 'response' && exceedsBodyLimit(outcome.response.body, maximumBytes)
        ? {
            ...outcome,
            response: { ...outcome.response, body: boundHttpBody(outcome.response.body, maximumBytes) }
        }
        : outcome;
}

export function boundHttpInteraction<Context>(
    interaction: HttpInteraction<Context>,
    maximumBytes: number
): HttpInteraction<Context> {
    const { request } = interaction;
    const outcome = boundHttpOutcome(interaction.outcome, maximumBytes);
    if (outcome === interaction.outcome && !exceedsBodyLimit(request.body, maximumBytes)) {
        return interaction;
    }

    return { ...interaction, outcome, request: { ...request, body: boundHttpBody(request.body, maximumBytes) } };
}

export function completeHttpBody(body: Uint8Array | null): RecordedHttpBody {
    return body === null || body.byteLength === 0
        ? { kind: 'absent' }
        : { bytes: new Uint8Array(body.buffer, body.byteOffset, body.byteLength), kind: 'complete' };
}

export function recordedHttpBody(body: Uint8Array | null): RecordedHttpBody {
    const bounded = boundHttpBody(completeHttpBody(body), httpTranscriptBodyByteLimit);

    return bounded.kind === 'complete' ? { ...bounded, bytes: Uint8Array.from(bounded.bytes) } : bounded;
}

export function httpHeadersSnapshot(headers: Headers): HttpHeadersSnapshot {
    return Object.freeze(Array.from(headers.entries(), function entry([ name, value ]) {
        return Object.freeze([ name.toLowerCase(), value ] as const);
    }));
}

export function recordedHttpError(error: unknown): RecordedHttpError {
    return error instanceof Error
        ? { message: error.message, name: error.name }
        : { message: String(error), name: 'Error' };
}

export function createHttpTranscriptRecorder<Context>(): HttpTranscriptRecorder<Context> {
    const store: TranscriptStore<HttpTranscriptEntry<Context> | TranscriptCaptureErrorEntry> = createTranscriptStore();
    let sequence = 0;

    return Object.freeze({
        currentScope: currentTranscriptScope,
        nextSequence() {
            const current = sequence;

            sequence += 1;

            return current;
        },
        record(interaction, scope) {
            store.recordWithEvidence(
                scope,
                [ 'http', boundHttpInteraction(interaction, httpTranscriptBodyByteLimit) ],
                [ 'http', interaction ]
            );
        },
        recordCaptureError(source, error, scope) {
            const entry: TranscriptCaptureErrorEntry = [ 'capture-error', {
                message: error instanceof Error ? error.message : String(error),
                source
            } ];

            store.recordInScope(scope, ...entry);
        },
        transcript: store.view
    });
}
