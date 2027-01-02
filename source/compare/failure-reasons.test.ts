import { suite, table, test } from '@overkill-dev/test';
import { z } from 'zod/v4';

import { messageWithReasons } from './failure-reasons.ts';

function invalidRecordError(): unknown {
    return z.object({ run: z.object({ id: z.string() }) }).safeParse({ run: { id: 1 } }).error;
}

const selfReferencingError = new Error('loops');
Object.defineProperty(selfReferencingError, 'cause', { value: selfReferencingError });

const innerError = new Error('inner reason');
const messageLessError = Object.defineProperty(new TypeError('replaced'), 'message', { value: '' });
const memberErrors = [ new Error('first', { cause: innerError }), new Error('second') ];
const sentenceErrors = [ new Error('Run failed.'), new Error('Disposal failed.') ];
const manyErrors = [ 'a', 'b', 'c', 'd', 'e', 'f', 'g' ].map(function toError(message) {
    return new Error(message);
});

export const testNode = suite('failure reasons in messages', [
    table({
        title: 'adds the reason to the message',
        cases: [
            { name: 'error', cause: new Error('cannot start'), expected: 'Loading failed: cannot start' },
            { name: 'thrown string', cause: 'plain reason', expected: 'Loading failed: plain reason' },
            { name: 'error without a message', cause: messageLessError, expected: 'Loading failed: TypeError' },
            {
                name: 'error received from another process',
                cause: { message: 'sent reason' },
                expected: 'Loading failed: sent reason'
            },
            {
                name: 'nested causes',
                cause: new Error('Outer failed.', { cause: innerError }),
                expected: 'Loading failed: Outer failed: inner reason'
            },
            {
                name: 'aggregate members',
                cause: new AggregateError(memberErrors, 'Both failed.'),
                expected: 'Loading failed: Both failed: first: inner reason; second'
            },
            {
                name: 'aggregate members that are sentences',
                cause: new AggregateError(sentenceErrors, 'Both failed.'),
                expected: 'Loading failed: Both failed: Run failed; Disposal failed.'
            },
            {
                name: 'many aggregate members',
                cause: new AggregateError(manyErrors, 'All failed.'),
                expected: 'Loading failed: All failed: a; b; c; d; e; 2 more'
            },
            {
                name: 'schema violation',
                cause: invalidRecordError(),
                expected: 'Loading failed: run.id: Invalid input: expected string, received number'
            },
            { name: 'cyclic cause', cause: selfReferencingError, expected: 'Loading failed: loops' }
        ],
        caseTitle(entry) {
            return entry.name;
        },
        test(scope) {
            const { cause, expected } = scope.parameters;
            scope.assert.equal(messageWithReasons('Loading failed.', cause), expected);

            return scope.assert.collect();
        }
    }),
    table({
        title: 'keeps the message without a new reason',
        cases: [
            { name: 'no cause', message: 'Loading failed.', cause: null },
            { name: 'undefined cause', message: 'Loading failed.', cause: undefined },
            { name: 'cause without text', message: 'Loading failed.', cause: { kind: 'evidence' } },
            { name: 'same message', message: 'Loading failed.', cause: new Error('Loading failed.') },
            { name: 'reason already included', message: 'Loading failed: gone.', cause: new Error('gone') }
        ],
        caseTitle(entry) {
            return entry.name;
        },
        test(scope) {
            const { cause, message } = scope.parameters;
            scope.assert.equal(messageWithReasons(message, cause), message);

            return scope.assert.collect();
        }
    }),
    test('keeps the sentences of a longer message apart from the reason', function (scope) {
        scope.assert.equal(
            messageWithReasons('The index is corrupt. Repair it.', new Error('unexpected end')),
            'The index is corrupt. Repair it. unexpected end'
        );

        return scope.assert.collect();
    }),
    test('adds a reason that only occurs inside a word of the message', function (scope) {
        scope.assert.equal(messageWithReasons('Cannot read run42.json', 42), 'Cannot read run42.json: 42');

        return scope.assert.collect();
    }),
    test('does not run accessors of a failure', function (scope) {
        const cause = Object.defineProperty(new Error('safe'), 'cause', {
            get(): never {
                throw new Error('cause accessor should not run');
            }
        });
        scope.assert.equal(messageWithReasons('Loading failed.', cause), 'Loading failed: safe');

        return scope.assert.collect();
    })
]);
