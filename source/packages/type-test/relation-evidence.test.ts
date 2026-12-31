import { suite, table, test } from '@overkill-dev/test';
import { combinedEvidence, established, unorderedEvidence, type RelationEvidence } from './relation-evidence.ts';

const uncertain = { kind: 'inconclusive', reason: 'Missing comparison evidence.' } as const;

async function compare(actual: string, expected: string): Promise<RelationEvidence> {
    return actual === '?' ? uncertain : established(actual === expected);
}

const equalEntry = established(true);
const differentEntry = established(false);

async function givenEvidence(evidence: RelationEvidence): Promise<RelationEvidence> {
    return evidence;
}

export const testNode = suite('type relation evidence', [
    test('does not compare the entries after a difference', async function (scope) {
        const compared: string[] = [];
        await combinedEvidence([ 'same', 'different', 'later' ], async function compareEntry(entry) {
            compared.push(entry);
            return established(entry !== 'different');
        });
        scope.assert.deepEqual(compared, [ 'same', 'different' ]);
        return scope.assert.collect();
    }),
    table({
        title: 'combines entries and prefers a difference over uncertainty',
        cases: [
            { title: 'no entries', evidence: [], result: equalEntry },
            { title: 'only equal entries', evidence: [ equalEntry, equalEntry ], result: equalEntry },
            { title: 'uncertain before equal', evidence: [ uncertain, equalEntry ], result: uncertain },
            { title: 'uncertain before different', evidence: [ uncertain, differentEntry ], result: differentEntry }
        ],
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { evidence, result } = scope.parameters;
            scope.assert.deepEqual(await combinedEvidence(evidence, givenEvidence), result);
            return scope.assert.collect();
        }
    }),
    test('does not compare alternate pairs when aligned members prove equality', async function (scope) {
        const result = await unorderedEvidence(
            [ 'a', 'b' ],
            [ 'a', 'b' ],
            uncertain,
            async function aligned(left, right) {
                if (left !== right) {
                    throw new Error('Unnecessary alternate comparison.');
                }
                return established(true);
            }
        );
        scope.assert.deepEqual(result, established(true));
        return scope.assert.collect();
    }),
    table({
        title: 'requires a complete assignment of unordered members',
        cases: [
            { title: 'different lengths', actual: [ 'a' ], expected: [], result: established(false) },
            { title: 'reordered members', actual: [ 'a', 'b' ], expected: [ 'b', 'a' ], result: established(true) },
            { title: 'incomplete matching', actual: [ 'a', 'a' ], expected: [ 'a', 'b' ], result: established(false) },
            { title: 'possible matching', actual: [ 'a', '?' ], expected: [ 'b', 'a' ], result: uncertain },
            {
                title: 'impossible matching despite uncertainty',
                actual: [ 'c', '?' ],
                expected: [ 'b', 'a' ],
                result: established(false)
            }
        ],
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { actual, expected, result } = scope.parameters;
            scope.assert.deepEqual(await unorderedEvidence(actual, expected, uncertain, compare), result);
            return scope.assert.collect();
        }
    })
]);
