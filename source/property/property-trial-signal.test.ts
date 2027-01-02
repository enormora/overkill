import { suite, test } from '@overkill-dev/test';
import { defineCompositeAssertion } from '../assert/assertion-extension.ts';
import { executePropertyNode, propertyExecutionDefaults } from '../test-support/property-execution.ts';
import { gen } from './generators.ts';
import { property } from './property-authoring.ts';

const receivesSignal = defineCompositeAssertion({
    name: 'receivesSignal',
    assert(check, signal: AbortSignal) {
        return check.equal(check.signal, signal);
    }
});

export const testNode = suite('property trial signal', [
    test('reaches custom assertions of the trial', async function (scope) {
        const node = property({
            title: 'trial signal',
            generator: gen.constant(1),
            test(_value, sample) {
                sample.assert(receivesSignal, sample.signal);
                return sample.assert.collect();
            }
        });
        const result = await executePropertyNode(node, propertyExecutionDefaults);
        scope.assert.equal(result.perTest[0]?.verdict, 'pass');
        return scope.assert.collect();
    })
]);
