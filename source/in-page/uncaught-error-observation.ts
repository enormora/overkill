import { isLateAssertionSignal } from '../test-backbone/assertion-control-error.ts';
import type { RunnerError } from '../test-backbone/runner-error.ts';
import type { PageErrorObservation } from './page-error-events.ts';
import { runnerErrorFromPage, type ErrorOrigin, type UncaughtPageError } from './uncaught-page-error.ts';

export type ObserveUncaughtErrors = (receive: (error: UncaughtPageError) => void) => PageErrorObservation;

export type UncaughtErrorObservation = {
    readonly crashed: () => boolean;
    readonly onCrash: (endTest: () => void) => void;
    readonly stop: () => readonly RunnerError[];
    readonly waitForPendingErrors: PageErrorObservation['waitForPendingErrors'];
};

export function observeTestErrors(
    observeUncaughtErrors: ObserveUncaughtErrors,
    origin: ErrorOrigin | null
): UncaughtErrorObservation {
    const errors: RunnerError[] = [];
    let endTest: (() => void) | null = null;
    const observation = observeUncaughtErrors(function receive(error) {
        if (isLateAssertionSignal(error.reason)) {
            return;
        }
        errors.push(runnerErrorFromPage(error, origin));
        if (origin !== null) {
            endTest?.();
        }
    });

    return {
        crashed() {
            return origin !== null && errors.length > 0;
        },
        onCrash(end) {
            endTest = end;
        },
        stop() {
            observation.stop();
            return errors;
        },
        waitForPendingErrors: observation.waitForPendingErrors
    };
}
