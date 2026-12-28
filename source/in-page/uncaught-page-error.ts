import type { AttemptId } from '../test-backbone/identity.ts';
import type { RunnerError } from '../test-backbone/runner-error.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';

export type UncaughtPageError = {
    readonly kind: 'uncaught-exception' | 'unhandled-rejection';
    readonly reason: unknown;
};

export type ErrorOrigin = {
    readonly attempt: AttemptId;
    readonly testCase: TestPlanCase;
};

type PortableReason = {
    readonly message: string;
    readonly name: string;
    readonly stack: string | null;
};

const labels: Readonly<Record<UncaughtPageError['kind'], string>> = {
    'uncaught-exception': 'Uncaught exception',
    'unhandled-rejection': 'Unhandled rejection'
};

function portableReason(reason: unknown): PortableReason {
    return reason instanceof Error
        ? { message: reason.message, name: reason.name, stack: reason.stack ?? null }
        : { message: String(reason), name: 'Error', stack: null };
}

type ErrorAttribution = Pick<RunnerError, 'attributedTo' | 'attributedToAttempt' | 'attributedToWork'>;

function attributionFor(origin: ErrorOrigin | null): ErrorAttribution {
    return origin === null
        ? { attributedTo: null, attributedToAttempt: null, attributedToWork: null }
        : {
            attributedTo: origin.testCase.id,
            attributedToAttempt: origin.attempt,
            attributedToWork: origin.testCase.workId
        };
}

export function runnerErrorFromPage(error: UncaughtPageError, origin: ErrorOrigin | null): RunnerError {
    const reason = portableReason(error.reason);
    return {
        ...attributionFor(origin),
        cause: { reason },
        diagnostics: [],
        message: `${labels[error.kind]}: ${reason.message}`,
        subtype: error.kind
    };
}
