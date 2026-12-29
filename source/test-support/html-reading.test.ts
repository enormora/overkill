import { suite, test } from '@overkill-dev/test';

import { elementContents, tableRows } from './html-reading.ts';

const document = [
    '<p class="note">first</p><pre>code</pre><p>second\nline</p>',
    '<table><thead><tr><th>Name</th><th>Value</th></tr></thead>',
    '<tbody><tr><td>one</td><td>1</td></tr><tr><td>two</td></tr></tbody></table>',
    '<table><thead><tr><th>Other</th></tr></thead><tbody><tr><td>ignored</td></tr></tbody></table>'
]
    .join('');

export const testNode = suite('HTML reading', [
    test('reads the contents of every element with the exact name', function (scope) {
        scope.assert.deepEqual(elementContents(document, 'p'), [ 'first', 'second\nline' ]);
        return scope.assert.collect();
    }),
    test('reads the rows of tables that have the column', function (scope) {
        scope.assert.deepEqual(tableRows(document, 'Value'), [
            { Name: 'one', Value: '1' },
            { Name: 'two', Value: '' }
        ]);
        return scope.assert.collect();
    }),
    test('reads no rows when no table has the column', function (scope) {
        scope.assert.deepEqual(tableRows(document, 'Missing'), []);
        return scope.assert.collect();
    })
]);
