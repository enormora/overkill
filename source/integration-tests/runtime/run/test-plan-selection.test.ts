import { suite, test } from '@overkill-dev/test';

import { discoveredSelectionPlan, seededSelectionOptions } from '../../../test-support/selection-plan-fixture.ts';
import { planTestSelection } from '../../../run/test-plan-selection.ts';

export const testNode = suite('exact test plan selection', [
    test('partitions selected work without overlap or lost discovery', async function (scope) {
        const plan = discoveredSelectionPlan();
        const shards = await Promise.all([ 1, 2, 3, 4, 5 ].map(async function selectShard(index) {
            const selected = await planTestSelection(plan, {
                ...seededSelectionOptions,
                selection: {
                    kind: 'filter',
                    filter: {
                        kind: 'not',
                        filter: {
                            kind: 'equals',
                            field: 'title',
                            value: 'second'
                        }
                    }
                },
                shard: { index, total: 5 }
            });
            if (selected.kind === 'selected') {
                const { cases, discoveredCases } = selected.testPlan;
                return { status: 'passed', planned: cases.length, discovered: discoveredCases.length, cases };
            }
            const { status, summary } = selected.result;
            return { status, planned: summary.planned, discovered: summary.discovered, cases: [] };
        }));
        const observed = shards.flatMap(function selectedTitles({ cases }) {
            return cases.map(function (entry) {
                return entry.id.title;
            });
        });
        scope.assert.deepEqual(
            observed.toSorted(function alphabetical(left, right) {
                return left.localeCompare(right);
            }),
            [ 'first', 'third' ]
        );
        scope.assert.deepEqual(
            shards.map(function summarizeShard({ status, planned, discovered }) {
                return { status, planned, discovered };
            }),
            shards.map(function expectedSummary({ cases }) {
                return { status: 'passed', planned: cases.length, discovered: 3 };
            })
        );
        return scope.assert.collect();
    })
]);
