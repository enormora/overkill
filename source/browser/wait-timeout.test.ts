import { suite, table, test } from '@overkill-dev/test';
import { runWithSoftDeadline } from '../test-backbone/soft-timeout.ts';
import { createContextDouble } from '../test-support/page-expect-recording.ts';
import { assertWaitTimeout, limitWaits, resolveCheckTimeout } from './wait-timeout.ts';

async function resolveWithRemaining(remainingMilliseconds: number): Promise<number | null> {
    return await runWithSoftDeadline(function readRemaining() {
        return remainingMilliseconds;
    }, async function resolveDefault() {
        return resolveCheckTimeout(createContextDouble(), undefined);
    });
}

export const testNode = suite('Wait timeout', [
    table({
        title: 'leaves time before the soft timeout',
        cases: [
            { name: 'a second of a long limit', remaining: 10_000, timeout: 9000 },
            { name: 'a fifth of a short limit', remaining: 1000, timeout: 800 },
            { name: 'whole milliseconds', remaining: 4.5, timeout: 3 },
            { name: 'one millisecond at the limit', remaining: 0, timeout: 1 },
            { name: 'one millisecond past the limit', remaining: -50, timeout: 1 }
        ],
        caseTitle({ name }) {
            return name;
        },
        async test(scope) {
            const { remaining, timeout } = scope.parameters;
            scope.assert.equal(await resolveWithRemaining(remaining), timeout);
            return scope.assert.collect();
        }
    }),
    test('stays open without a soft timeout', function (scope) {
        scope.assert.null(resolveCheckTimeout(createContextDouble(), undefined));
        return scope.assert.collect();
    }),
    test('prefers the runtime default to the inferred limit', async function (scope) {
        const context = createContextDouble();
        limitWaits(context, 250);
        const timeout = await runWithSoftDeadline(function readRemaining() {
            return 10_000;
        }, async function resolveDefault() {
            return resolveCheckTimeout(context, undefined);
        });
        scope.assert.equal(timeout, 250);
        return scope.assert.collect();
    }),
    test('prefers the limit of one check to the runtime default', function (scope) {
        const context = createContextDouble();
        limitWaits(context, 250);
        scope.assert.equal(resolveCheckTimeout(context, 40), 40);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects',
        cases: [ 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY ],
        caseTitle: String,
        test(scope) {
            const timeout = scope.parameters;
            scope.assert.throws(function () {
                assertWaitTimeout(timeout, 'timeout');
            }, { name: 'TypeError', message: 'timeout must be a positive whole number of milliseconds.' });
            return scope.assert.collect();
        }
    })
]);
