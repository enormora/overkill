import { suite, test } from '../test/test.entry-point.ts';
import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import type { PropertyBody } from '../property/property.entry-point.ts';
import type { ModelTransition } from '../model/model.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import {
    checkLinearizability,
    linearizability,
    type LinearizabilityProgram,
    type LinearizabilityResult,
    type LinearizabilityTransition
} from './linearizability.entry-point.ts';

export const testNode = suite('Checking concurrent operation histories', [
    test('infers observation types and accepts deterministic model transitions', function (scope) {
        scope.assert(types.equal<IsAssignable<ModelTransition<number>, LinearizabilityTransition<number>>, true>());
        const controller = new AbortController();
        const result = checkLinearizability({
            history: [ { kind: 'invoke', id: 'one', operation: 1 }, {
                kind: 'respond',
                id: 'one',
                outcome: { kind: 'returned', value: 'one' }
            } ],
            model: {
                initial() {
                    return 0;
                },
                transition(state, observation) {
                    scope.assert(types.equal<typeof state, number>());
                    scope.assert(types.equal<typeof observation.operation, number>());
                    if (observation.outcome.kind === 'returned') {
                        scope.assert(types.equal<typeof observation.outcome.value, string>());
                    }
                    return { kind: 'alternatives', states: [ state, state + 1 ] };
                }
            },
            maxWork: 100,
            signal: controller.signal
        });
        scope.assert(types.equal<IsEqual<typeof result, Promise<LinearizabilityResult>>, true>());
        return scope.assert.collect();
    }),
    test('infers concurrent operation and output types', function (scope) {
        const body = linearizability({
            create() {
                return { value: 0 };
            },
            run(operation: number, system, signal) {
                scope.assert(types.equal<typeof system.value, number>());
                scope.assert(types.equal<IsEqual<typeof signal, AbortSignal>, true>());
                return String(operation);
            },
            model: {
                initial() {
                    return 0;
                },
                transition(state, observation) {
                    scope.assert(types.equal<typeof observation.operation, number>());
                    if (observation.outcome.kind === 'returned') {
                        scope.assert(types.equal<typeof observation.outcome.value, string>());
                    }
                    return { kind: 'enabled', state };
                }
            },
            maxWork: 100
        });
        scope.assert(types.equal<IsEqual<typeof body, PropertyBody<LinearizabilityProgram<number>>>, true>());
        return scope.assert.collect();
    })
]);
