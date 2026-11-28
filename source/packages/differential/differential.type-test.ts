import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { PropertyBody, PropertySampleScope } from '../property/property.entry-point.ts';
import { differential } from './differential.entry-point.ts';

export const testNode = suite('Differential oracles and observation inference', [
    test('infers output and preserves typed reconstruction', function (scope) {
        const body = differential({
            implementations: [
                {
                    name: 'one',
                    run: String
                },
                {
                    name: 'two',
                    async run(input: number) {
                        return input.toString();
                    }
                }
            ],
            check(observations, sample) {
                scope.assert(types.equal<IsEqual<typeof sample, PropertySampleScope<number>>, true>());
                const inferredResult = observations[0].input;
                scope.assert(types.equal<typeof inferredResult, number>());
                const { outcome } = observations[0];
                if (outcome.kind === 'returned') {
                    scope.assert(types.equal<typeof outcome.value, string>());
                } else {
                    scope.assert(types.equal<typeof outcome.error, unknown>());
                }
                return sample.assert.collect();
            }
        });
        scope.assert(types.equal<IsEqual<typeof body, PropertyBody<number>>, true>());
        return scope.assert.collect();
    }),
    test('rejects a single implementation', function (scope) {
        scope.assert(types.rejectsCall('argument-type'), function () {
            return differential<number, number>({
                implementations: [ {
                    name: 'only',
                    run(input: number) {
                        return input;
                    }
                } ],
                check() {
                    throw new Error('not executed');
                }
            });
        });
        return scope.assert.collect();
    })
]);
