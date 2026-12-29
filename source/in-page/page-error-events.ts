import type { UncaughtPageError } from './uncaught-page-error.ts';

export type PageErrorSource = {
    readonly events: EventTarget;
    readonly leaveUnhandled: (reason: unknown) => void;
};

export type PageErrorObservation = {
    readonly stop: () => void;
    readonly waitForPendingErrors: () => Promise<void>;
};

export function observePageErrors(
    source: PageErrorSource,
    receive: (error: UncaughtPageError) => void
): PageErrorObservation {
    const waiting = new Map<unknown, () => void>();

    function receiveException(event: Event): void {
        const reason: unknown = Reflect.get(event, 'error') ?? Reflect.get(event, 'message');
        receive({ kind: 'uncaught-exception', reason });
    }
    function receiveRejection(event: Event): void {
        const reason: unknown = Reflect.get(event, 'reason');
        const finishWaiting = waiting.get(reason);
        if (finishWaiting === undefined) {
            receive({ kind: 'unhandled-rejection', reason });
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        finishWaiting();
    }
    source.events.addEventListener('error', receiveException);
    source.events.addEventListener('unhandledrejection', receiveRejection);
    return {
        stop() {
            source.events.removeEventListener('error', receiveException);
            source.events.removeEventListener('unhandledrejection', receiveRejection);
        },
        async waitForPendingErrors() {
            const marker = Symbol('every earlier rejection was reported');
            const reported = Promise.withResolvers<undefined>();
            waiting.set(marker, function finishWaiting() {
                reported.resolve(undefined);
            });
            source.leaveUnhandled(marker);
            await reported.promise;
        }
    };
}
