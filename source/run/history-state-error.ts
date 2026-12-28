import { RunCollectionError } from './run-errors.ts';

type HistoryReadFailure = 'corrupt' | 'missing' | 'unreadable' | 'unsupported';

export class HistoryReadError extends RunCollectionError {
    private readonly failure: HistoryReadFailure;

    public constructor(message: string, options: Readonly<ErrorOptions>, reason: HistoryReadFailure) {
        super(message, options, 'runtime-state');
        this.name = 'HistoryReadError';
        this.failure = reason;
    }

    public reason(): HistoryReadFailure {
        return this.failure;
    }
}

export function parseHistoryJson(source: string, diagnostic: string): unknown {
    try {
        return JSON.parse(source);
    } catch (error: unknown) {
        throw new HistoryReadError(diagnostic, { cause: error }, 'corrupt');
    }
}

export function historyStateError(cause: unknown): RunCollectionError {
    if (cause instanceof RunCollectionError) {
        return cause;
    }
    return new RunCollectionError(
        'History state is unavailable. Run overkill history compact to repair it.',
        { cause },
        'runtime-state'
    );
}

export function historyOperationError(cause: unknown): RunCollectionError {
    if (cause instanceof RunCollectionError) {
        return cause;
    }
    return new RunCollectionError(
        `History operation failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
        'runtime-state'
    );
}

class UnsupportedHistoryVersionError extends RunCollectionError {
    public constructor(version: number, options: Readonly<ErrorOptions>) {
        super(
            `Unsupported history schema version ${version}. Use a compatible Overkill version.`,
            options,
            'runtime-state'
        );
        this.name = 'UnsupportedHistoryVersionError';
    }
}

export function parsedSchemaVersion(value: unknown): number | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }
    const version: unknown = Reflect.get(value, 'version');
    return typeof version === 'number' && Number.isSafeInteger(version) ? version : null;
}

function historySchemaVersion(source: string): number | null {
    try {
        return parsedSchemaVersion(JSON.parse(source));
    } catch {
        return null;
    }
}

export function assertSupportedHistoryVersion(source: string, maximum: number): void {
    const version = historySchemaVersion(source);
    if (version !== null && version > maximum) {
        throw new UnsupportedHistoryVersionError(version, { cause: null });
    }
}
