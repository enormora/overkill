import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { isEqualTo, type IsAssignable } from '../../test-support/type-relations.ts';
import type { Suite } from '../engine/engine.entry-point.ts';
import { gen } from '../property/property.entry-point.ts';
import {
    defineConfigTests,
    type loadTypeScriptProject,
    type ConfigInput,
    type ConfigProject,
    type ConfigSource
} from './eslint-test.entry-point.ts';

export const testNode = suite('ESLint config test types', [
    test('retains named config selection and independent suite types', function (scope) {
        const configs: Record<'strict', ConfigSource> = { strict: [] };
        const definition = defineConfigTests({
            name: 'policy',
            configs,
            project: { kind: 'virtual', files: {} },
            inventories: [],
            files: [],
            fixtures: [],
            generation: [ {
                title: 'input',
                configs: [ 'strict' ],
                project: { kind: 'virtual', files: {} },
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
    }),
    test('accepts loaded TypeScript projects', function (scope) {
        type LoadedProject = Awaited<ReturnType<typeof loadTypeScriptProject>>;
        scope.assert(types.equal<IsAssignable<LoadedProject, ConfigProject>, true>());
        return scope.assert.collect();
    }),
    test('rejects hand-written TypeScript projects', function (scope) {
        type HandWrittenProject = { readonly kind: 'typescript'; readonly root: string; };
        scope.assert(types.equal<IsAssignable<HandWrittenProject, ConfigProject>, false>());
        return scope.assert.collect();
    })
]);
