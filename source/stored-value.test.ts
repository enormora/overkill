import { suite, test } from '@overkill-dev/test';
import { createStoredList } from './stored-value.ts';

export const testNode = suite('Stored list', [
    test('appends after the entries that are already stored', function (scope) {
        const list = createStoredList<string>();
        list.write([ 'first' ]);
        list.append([ 'second', 'third' ]);
        scope.assert.deepEqual(list.read(), [ 'first', 'second', 'third' ]);
        return scope.assert.collect();
    }),
    test('leaves an earlier read unchanged when entries are appended', function (scope) {
        const list = createStoredList<string>();
        list.append([ 'first' ]);
        const earlier = list.read();
        list.append([ 'second' ]);
        scope.assert.deepEqual(earlier, [ 'first' ]);
        return scope.assert.collect();
    }),
    test('leaves the written entries unchanged when entries are appended', function (scope) {
        const written = [ 'first' ];
        const list = createStoredList<string>();
        list.write(written);
        list.append([ 'second' ]);
        scope.assert.deepEqual(written, [ 'first' ]);
        return scope.assert.collect();
    })
]);
