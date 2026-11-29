import { suite, test } from '../test/test.entry-point.ts';
import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import {
    parseWitnessFile,
    type EncodedPropertyInput,
    type PropertyWitnessFile,
    type SimulationWitnessFile,
    type WitnessFile,
    type WitnessHeader,
    type PropertyWitnessTarget
} from './engine.entry-point.ts';

export const testNode = suite('witness kinds narrow without casts', [
    test('types the witness document', function (scope) {
        const witness = parseWitnessFile(null);
        scope.assert(types.equal<IsEqual<typeof witness, WitnessFile>, true>());
        scope.assert(types.equal<IsAssignable<typeof witness, WitnessHeader>, true>());
        return scope.assert.collect();
    }),
    test('narrows property evidence', function (scope) {
        const witness = parseWitnessFile(null);
        if (witness.kind === 'property') {
            scope.assert(types.equal<IsEqual<typeof witness, PropertyWitnessFile>, true>());
            scope.assert(types.equal<IsEqual<typeof witness.target, PropertyWitnessTarget>, true>());
            scope.assert(types.equal<IsEqual<typeof witness.counterexample, EncodedPropertyInput>, true>());
            scope.assert(types.equal<typeof witness.seed, string>());
        }
        return scope.assert.collect();
    }),
    test('narrows simulation evidence', function (scope) {
        const witness = parseWitnessFile(null);
        if (witness.kind === 'simulation') {
            scope.assert(types.equal<IsEqual<typeof witness, SimulationWitnessFile>, true>());
            scope.assert(types.equal<typeof witness.seed, string | null>());
        }
        return scope.assert.collect();
    })
]);
