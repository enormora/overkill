import { suite, table, test, testDouble, type TestScope } from '@overkill-dev/test';
import { defineResource, withResource } from '@overkill-dev/test/resources';

const greeting = defineResource({
    name: 'greeting',
    scope: 'per-case',
    requirements: [],
    async acquire() {
        return { text: 'hello' };
    },
    async dispose() {
        return undefined;
    }
});

export const testNode = suite('Portable tests', [
    test('passes', function (scope) {
        scope.assert.deepEqual({ nested: [ 'value' ] }, { nested: [ 'value' ] });
        return scope.assert.collect();
    }),
    test('fails', function (scope) {
        scope.assert.equal('actual text', 'expected text');
        return scope.assert.collect();
    }),
    test('stops at a failed requirement', function (scope: TestScope) {
        scope.require.defined(undefined);
        throw new Error('The body continued.');
    }),
    test('reports an error of the body', function () {
        throw new RangeError('test body error');
    }),
    test('answers through a double', function (scope) {
        const answer = testDouble<(question: string) => string>({
            answer(call) {
                return `${call.arguments[0]} answered`;
            }
        });
        scope.assert.equal(answer('question'), 'question answered');
        return scope.assert.collect();
    }),
    test(
        'uses a resource of its own realm',
        withResource(greeting, function (scope) {
            scope.assert.equal(scope.resources.greeting.text, 'hello');
            return scope.assert.collect();
        })
    ),
    test('draws from the seeded random stream', function (scope) {
        scope.assert.equal(scope.random.uuid(), 'another identifier');
        return scope.assert.collect();
    }),
    table({
        title: 'reads a table row',
        cases: [ 'matching', 'other' ],
        caseTitle(value) {
            return `${value} row`;
        },
        test(scope) {
            scope.assert.equal(scope.parameters, 'matching');
            return scope.assert.collect();
        }
    })
]);
