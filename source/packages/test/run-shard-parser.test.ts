import { table, suite, test } from '@overkill-dev/test';

import { parseRunShard } from './run-shard-parser.ts';

export const testNode = suite('shard argument validation', [
    table({
        title: 'rejects malformed shard arguments',
        cases: [ '', '1', '1/', '/2', '0/2', '1/0', '-1/2', '1/2/3', '1.5/2', '01/2', '1/2 ' ],
        caseTitle(value) {
            return JSON.stringify(value);
        },
        test(scope) {
            const value = scope.parameters;

            scope.assert.throws(function () {
                parseRunShard(value);
            }, { message: `Run shard must use i/n syntax with positive integers: ${value}` });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects unsafe shard integers',
        cases: [
            { value: '9007199254740992/9007199254740992', component: 'index' },
            { value: '1/9007199254740992', component: 'total' }
        ],
        caseTitle({ value }) {
            return value;
        },
        test(scope) {
            const { value, component } = scope.parameters;

            scope.assert.throws(function () {
                parseRunShard(value);
            }, { message: `Shard ${component} must be a positive safe integer: 9007199254740992` });
            return scope.assert.collect();
        }
    }),
    test('enforces the shard index range', function (scope) {
        scope.assert.throws(function () {
            parseRunShard('3/2');
        }, { message: 'Shard index must not exceed shard total: 3/2' });
        scope.assert.deepEqual(parseRunShard('2/2'), { index: 2, total: 2 });
        scope.assert.deepEqual(parseRunShard('1/9007199254740991'), { index: 1, total: Number.MAX_SAFE_INTEGER });
        return scope.assert.collect();
    })
]);
