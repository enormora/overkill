import { gen, property } from '@overkill-dev/test/property';
import { planMutantInvocation } from '../packages/stryker-runner/mutation-selection.ts';
import { mutationCoverageFixture } from '../test-support/mutation-coverage-fixture.ts';

const counter = gen.integer({ min: 0, max: 2 });
const requestedCases = gen.tuple(gen.constant(true), gen.boolean(), gen.boolean());
const generator = gen.tuple(counter, counter, counter, requestedCases);

export const testNode = property({
    title: 'narrows a mutation run only when its filter includes every positive coverage owner',
    generator,
    settings: { newTrials: 120, maxWork: 50_000 },
    test([ first, second, unrelated, filter ], sample) {
        const { baseline, options } = mutationCoverageFixture('perTest');
        const counts = [ first, second, unrelated ];
        const ids = baseline.catalog.map(function (entry) {
            return entry.id;
        });
        const requested = ids.filter(function (_id, index) {
            return filter[index] === true;
        });
        const campaign = {
            ...baseline,
            coverage: {
                static: {},
                perTest: Object.fromEntries(ids.map(function (id, index) {
                    return [ id, { mutant: counts[index] ?? 0 } ];
                }))
            }
        };
        const hasOwners = counts.some(function hasCoverage(count) {
            return count > 0;
        });
        const includesOwners = counts.every(function coversOwner(count, index) {
            return count === 0 || filter[index] === true;
        });
        const invocation = planMutantInvocation({
            root: '/project',
            campaign,
            input: { ...options, testFilter: requested },
            ignoreStatic: false
        });
        sample.assert.deepEqual(invocation.selected, hasOwners && includesOwners ? requested : ids);
        return sample.assert.collect();
    }
});
