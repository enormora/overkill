import { createDeterministicClock, type DeterministicClock } from '@enormora/clock';
import { suite, table, test } from '@overkill-dev/test';
import { millisecondsUntilSoftTimeout } from '../test-backbone/soft-timeout.ts';
import { runSupervisedCase, type SupervisedCase } from '../test-support/supervised-case.ts';
import { createExecutionSupervision } from './execution-supervision.ts';

type TimedCase = Pick<SupervisedCase, 'controls' | 'timeoutPolicy'> & {
    readonly beforeReading: (clock: DeterministicClock) => void;
};

const timeoutPolicy = { hardTimeoutMilliseconds: 1000, timeoutMilliseconds: 100 };

function readImmediately(): undefined {
    return undefined;
}

async function readRemainingTime(timed: TimedCase): Promise<readonly (number | null)[]> {
    const clock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
    const readings: (number | null)[] = [];
    await runSupervisedCase({
        clock,
        supervision: createExecutionSupervision(),
        timeoutPolicy: timed.timeoutPolicy,
        controls: timed.controls,
        body(scope) {
            timed.beforeReading(clock);
            readings.push(millisecondsUntilSoftTimeout());
            scope.assert.true(true);
            return scope.assert.collect();
        }
    });
    return readings;
}

export const testNode = suite('Time until the soft timeout', [
    table({
        title: 'is available while a test runs',
        cases: [
            {
                name: 'starts with the whole limit',
                timed: { controls: {}, timeoutPolicy, beforeReading: readImmediately },
                remaining: 100
            },
            {
                name: 'shrinks as time passes',
                timed: {
                    controls: {},
                    timeoutPolicy,
                    beforeReading(clock: DeterministicClock) {
                        clock.advanceByMilliseconds(30);
                    }
                },
                remaining: 70
            },
            {
                name: 'follows the shorter limit of one test',
                timed: { controls: { timeoutMilliseconds: 40 }, timeoutPolicy, beforeReading: readImmediately },
                remaining: 40
            },
            {
                name: 'is null without a timeout policy',
                timed: { controls: {}, timeoutPolicy: null, beforeReading: readImmediately },
                remaining: null
            }
        ],
        caseTitle({ name }) {
            return name;
        },
        async test(scope) {
            const { timed, remaining } = scope.parameters;
            scope.assert.deepEqual(await readRemainingTime(timed), [ remaining ]);
            return scope.assert.collect();
        }
    }),
    test('is null outside a test', function (scope) {
        scope.assert.null(millisecondsUntilSoftTimeout());
        return scope.assert.collect();
    })
]);
