import { suite, test } from '@overkill-dev/test';
import { createTemporaryDirectoryResource, withResource } from '@overkill-dev/test/resources';

const scratch = createTemporaryDirectoryResource('scratch');

export const testNode = suite('Page tests', [
    test('reports a node of the document', function (scope) {
        const pageDocument: unknown = Reflect.get(globalThis, 'document');
        scope.assert.equal(pageDocument, null);
        return scope.assert.collect();
    }),
    test(
        'asks for a resource of the host',
        withResource(scratch, function (scope) {
            return scope.assert.collect();
        })
    ),
    test('leaves an error uncaught', async function (scope) {
        const neverSettled = Promise.withResolvers<undefined>();
        queueMicrotask(function fail() {
            throw new RangeError('test uncaught error');
        });
        await neverSettled.promise;
        return scope.assert.collect();
    }),
    test('leaves a rejection unhandled', function (scope) {
        Promise.withResolvers<never>().reject(new RangeError('test unhandled rejection'));
        scope.assert.equal(1, 1);
        return scope.assert.collect();
    })
]);
