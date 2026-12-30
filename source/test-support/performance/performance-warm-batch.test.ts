import { suite, table, test } from '@overkill-dev/test';
import { countObjectBytes } from './performance-warm-batch.ts';

const objects = { space_name: 'old_space', space_used_size: 100 };

export const testNode = suite('Warm batch heap measurement', [
    test('adds up the objects of all heap areas', function (scope) {
        const largeObjects = { space_name: 'large_object_space', space_used_size: 20 };
        scope.assert.equal(countObjectBytes([ objects, largeObjects ]), 120);
        return scope.assert.collect();
    }),
    table({
        title: 'leaves out the compiled code in',
        cases: [
            'code_space',
            'code_large_object_space',
            'trusted_space',
            'trusted_large_object_space'
        ] as const,
        caseTitle(space) {
            return space;
        },
        test(scope) {
            const code = { space_name: scope.parameters, space_used_size: 5000 };
            scope.assert.equal(countObjectBytes([ objects, code ]), 100);
            return scope.assert.collect();
        }
    })
]);
