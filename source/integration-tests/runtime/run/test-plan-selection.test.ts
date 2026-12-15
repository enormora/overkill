import { suite, test } from '@overkill-dev/test';

import { discoveredSelectionPlan, seededSelectionOptions } from '../../../test-support/selection-plan-fixture.ts';
import { planTestSelection } from '../../../run/test-plan-selection.ts';

export const testNode = suite('exact test plan selection', [
    test('partitions selected work without overlap or lost discovery', async function (scope) {
        const plan = discoveredSelectionPlan();
        const observed: string[] = [];
        for (const index of [ 1, 2, 3, 4, 5 ]) {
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
                scope.assert.equal(selected.testPlan.discoveredCases.length, 3);
                observed.push(...selected.testPlan.cases.map(function (entry) {
                    return entry.id.title;
                }));
            } else {
                scope.assert.deepEqual(
                    [ selected.result.status, selected.result.summary.planned, selected.result.summary.discovered ],
                    [ 'passed', 0, 3 ]
                );
            }
        }
        scope.assert.deepEqual(
            observed.toSorted(function alphabetical(left, right) {
                return left.localeCompare(right);
            }),
            [ 'first', 'third' ]
        );
        return scope.assert.collect();
    })
]);
