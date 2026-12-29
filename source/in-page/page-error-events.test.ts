import { suite, table, test } from '@overkill-dev/test';
import { observePageErrors, type PageErrorSource } from './page-error-events.ts';
import type { UncaughtPageError } from './uncaught-page-error.ts';

const reason = new RangeError('test error');

function pageEvent(type: string, fields: Readonly<Record<string, unknown>>): Event {
    return Object.assign(new Event(type), fields);
}

function openPage(): PageErrorSource {
    const events = new EventTarget();
    return {
        events,
        leaveUnhandled(unhandled) {
            events.dispatchEvent(pageEvent('unhandledrejection', { reason: unhandled }));
        }
    };
}

function observedErrors(event: Event): readonly UncaughtPageError[] {
    const page = openPage();
    const errors: UncaughtPageError[] = [];
    observePageErrors(page, function receive(error) {
        errors.push(error);
    });
    page.events.dispatchEvent(event);
    return errors;
}

export const testNode = suite('Page error events', [
    table({
        title: 'reports the reason of an event',
        cases: [
            {
                event: pageEvent('error', { error: reason, message: 'Uncaught test error' }),
                expected: { kind: 'uncaught-exception', reason }
            },
            {
                event: pageEvent('unhandledrejection', { reason }),
                expected: { kind: 'unhandled-rejection', reason }
            }
        ],
        caseTitle({ expected }) {
            return expected.kind;
        },
        test(scope) {
            const [ error ] = observedErrors(scope.parameters.event);
            scope.assert.equal(error?.kind, scope.parameters.expected.kind);
            scope.assert.equal(error?.reason, reason);
            return scope.assert.collect();
        }
    }),
    test('uses the message when the browser hides the error', function (scope) {
        const [ error ] = observedErrors(pageEvent('error', { error: null, message: 'Script error.' }));
        scope.assert.equal(error?.reason, 'Script error.');
        return scope.assert.collect();
    }),
    test('stops observing', function (scope) {
        const page = openPage();
        const errors: UncaughtPageError[] = [];
        const { stop } = observePageErrors(page, function receive(error) {
            errors.push(error);
        });
        stop();
        page.events.dispatchEvent(pageEvent('error', { error: reason }));
        page.events.dispatchEvent(pageEvent('unhandledrejection', { reason }));
        scope.assert.equal(errors.length, 0);
        return scope.assert.collect();
    }),
    test('waits until the page reported its earlier rejections without reporting the wait itself', async function (
        scope
    ) {
        const page = openPage();
        const reasons: unknown[] = [];
        const { waitForPendingErrors } = observePageErrors({
            events: page.events,
            leaveUnhandled(marker) {
                page.leaveUnhandled(reason);
                page.leaveUnhandled(marker);
            }
        }, function receive(error) {
            reasons.push(error.reason);
        });
        await waitForPendingErrors();
        scope.assert.deepEqual(reasons, [ reason ]);
        return scope.assert.collect();
    })
]);
