import { suite, test } from '@overkill-dev/test';

import { defaultHistoryPolicy } from '../config/history-policy.ts';
import { historyTimestamp, historyWork } from '../test-support/history-record-fixture.ts';
import { durationIndexProjection, emptyDurationState, ingestDurationState } from './duration-history-storage.ts';

const observation = {
    work: historyWork,
    observation: {
        durationMicroseconds: 10,
        observedAt: historyTimestamp,
        metadata: {
            profile: 'unit',
            testFamily: 'microtest',
            processModel: 'in-process',
            scheduling: 'serial',
            workerLifecycle: null
        }
    }
} as const;
const context = { familyVerdicts: [], now: historyTimestamp, policy: defaultHistoryPolicy };

export const testNode = suite('duration history retention', [
    test('placement excludes uncommitted runs while retaining independent observations', function (scope) {
        const pending = ingestDurationState(emptyDurationState(historyTimestamp), [ observation ], {
            ...context,
            run: { id: 'pending', startedAt: historyTimestamp }
        });
        const independent = ingestDurationState(pending, [ observation ], { ...context, run: null });
        scope.assert.deepEqual<unknown, unknown>(
            durationIndexProjection(independent, new Set()).entries[0]?.observations,
            [
                observation.observation
            ]
        );
        scope.assert.deepEqual<unknown, unknown>(
            durationIndexProjection(independent, new Set([ 'pending' ])).entries[0]?.observations,
            [
                observation.observation,
                observation.observation
            ]
        );
        return scope.assert.collect();
    }),
    test('equal timestamps retain deterministic run order including independent samples', function (scope) {
        const initial = {
            ...emptyDurationState(historyTimestamp),
            entries: [ {
                work: historyWork,
                lastObservedAt: null,
                count: 3,
                familyVerdicts: [],
                totalDurationMicroseconds: 30,
                observations: [ 'b', null, 'a' ].map(function sample(runId) {
                    return { runId, value: observation.observation };
                })
            } ]
        };
        const retained = ingestDurationState(initial, [], { ...context, run: null });
        scope.assert.deepEqual<unknown, unknown>(
            retained.entries[0]?.observations.map(function identity(sample) {
                return sample.runId;
            }),
            [ null, 'a', 'b' ]
        );
        const reversed = {
            ...initial,
            entries: initial.entries.map(function reverse(entry) {
                return { ...entry, observations: entry.observations.toReversed() };
            })
        };
        scope.assert.deepEqual<unknown, unknown>(
            ingestDurationState(reversed, [], { ...context, run: null }),
            retained
        );
        scope.assert.equal(retained.entries[0]?.count, 3);
        scope.assert.equal(retained.entries[0]?.totalDurationMicroseconds, 30);
        return scope.assert.collect();
    }),
    test('observation trimming preserves counts and accumulated duration', function (scope) {
        let state = emptyDurationState(historyTimestamp);
        for (let index = 0; index < 25; index += 1) {
            state = ingestDurationState(state, [ observation ], {
                ...context,
                run: { id: `run-${index}`, startedAt: historyTimestamp }
            });
        }
        scope.assert.equal(state.entries[0]?.observations.length, 20);
        scope.assert.equal(state.entries[0]?.count, 25);
        scope.assert.equal(state.entries[0]?.totalDurationMicroseconds, 250);
        return scope.assert.collect();
    }),
    test('expired records cannot resurrect old work history', function (scope) {
        const state = ingestDurationState(emptyDurationState(historyTimestamp), [ observation ], {
            ...context,
            run: { id: 'expired', startedAt: '2026-01-01T00:00:00.000Z' }
        });
        scope.assert.equal(state.entries.length, 0);
        return scope.assert.collect();
    }),
    test('retains a family verdict without producing a duration sample', function (scope) {
        const work = { ...historyWork, familyVariant: { family: 'fixture', key: 'variant' } };
        const state = ingestDurationState(emptyDurationState(historyTimestamp), [], {
            ...context,
            familyVerdicts: [ { work, status: 'failed' } ],
            run: { id: 'verdict-only', startedAt: historyTimestamp }
        });
        scope.assert.deepEqual<unknown, unknown>(state.entries[0]?.familyVerdicts, [
            { runId: 'verdict-only', observedAt: historyTimestamp, status: 'failed' }
        ]);
        const [ duration ] = durationIndexProjection(state, new Set([ 'verdict-only' ])).entries;
        scope.assert.equal(duration?.observations.length, 0);
        return scope.assert.collect();
    }),
    test('stale work entries are pruned', function (scope) {
        const earlier = '2026-01-01T00:00:00.000Z';
        const initial = ingestDurationState(emptyDurationState(earlier), [ {
            ...observation,
            observation: { ...observation.observation, observedAt: earlier }
        } ], { ...context, now: earlier, run: { id: 'old', startedAt: earlier } });
        const retained = ingestDurationState(initial, [], { ...context, run: null });
        scope.assert.equal(retained.entries.length, 0);
        return scope.assert.collect();
    })
]);
