import { suite, table } from '@overkill-dev/test';
import { utf8ByteLength } from './utf8-byte-length.ts';

export const testNode = suite('UTF-8 byte length', [
    table({
        title: 'counts encoded bytes',
        cases: [
            { description: 'empty text', text: '', bytes: 0 },
            { description: 'one-byte character', text: 'a', bytes: 1 },
            { description: 'two-byte character', text: 'é', bytes: 2 },
            { description: 'three-byte character', text: '€', bytes: 3 },
            { description: 'surrogate pair', text: '💥', bytes: 4 },
            { description: 'lone surrogate as its replacement character', text: '\u{D83D}', bytes: 3 }
        ] as const,
        caseTitle({ description }) {
            return description;
        },
        test(scope) {
            scope.assert.equal(utf8ByteLength(scope.parameters.text), scope.parameters.bytes);
            return scope.assert.collect();
        }
    })
]);
