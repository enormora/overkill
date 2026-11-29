import { test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type { Suite } from '../engine/engine.entry-point.ts';
import { gen } from '../property/property.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import { defineConfigTests, type ConfigInput, type ConfigSource } from './eslint-test.entry-point.ts';

export const testNode = test('retains named config selection and independent suite types', function (scope) {
    const configs: Record<'strict', ConfigSource> = { strict: [] };
    const definition = defineConfigTests({
        name: 'policy',
        configs,
        project: { kind: 'virtual', files: {}, dependencies: { kind: 'none' } },
        inventories: [],
        files: [],
        fixtures: [],
        generation: [ {
            title: 'input',
            configs: [ 'strict' ],
            project: { kind: 'virtual', files: {}, dependencies: { kind: 'none' } },
            generator: {
                kind: 'custom',
                input: gen.constant(null).map(function input(): ConfigInput {
                    return { filename: 'file.js', code: '', files: {} };
                })
            }
        } ]
    });
    const inferredResult = isEqualTo<Suite>()(definition.checks());
    scope.assert(types.equal<typeof inferredResult, true>());
    const inferredResult2 = isEqualTo<Suite>()(definition.fixtures());
    scope.assert(types.equal<typeof inferredResult2, true>());
    const inferredResult3 = isEqualTo<Suite>()(definition.properties());
    scope.assert(types.equal<typeof inferredResult3, true>());
    return scope.assert.collect();
});
