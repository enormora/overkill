import { suite, table, test } from '@overkill-dev/test';

import { serializeValue } from '../compare/serialized-value.ts';
import type { Diff } from '../diff/diff-shape.ts';
import type { FailedLeafCheck } from '../assertion-protocol/assertion-node-shape.ts';
import { defaultFailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';
import { createReportingContext } from '../engine/reporting-context.ts';
import { followUpWork } from '../test-support/failure-follow-up-fixture.ts';
import { briefFailureExcerpt } from './brief-failure-excerpt.ts';

const leaf: FailedLeafCheck = {
    kind: 'leaf',
    source: 'assert',
    id: 'check',
    summary: 'values differ',
    path: [],
    sourceLocations: [ { kind: 'unknown' } ],
    expected: serializeValue(42),
    actual: serializeValue(19),
    diff: null
};

const context = createReportingContext({ projectRoot: null });
const oneLine = createReportingContext({
    projectRoot: null,
    failureArtifacts: {
        ...defaultFailureArtifactPolicy,
        rendering: { capturedOutputBytes: 1, diffLines: 1, valueBytes: 120 }
    }
});
const tiny = createReportingContext({
    projectRoot: null,
    failureArtifacts: {
        ...defaultFailureArtifactPolicy,
        rendering: { capturedOutputBytes: 1, diffLines: 1, valueBytes: 1 }
    }
});
const clipsEachLine = createReportingContext({
    projectRoot: null,
    failureArtifacts: {
        ...defaultFailureArtifactPolicy,
        rendering: { capturedOutputBytes: 1, diffLines: 3, valueBytes: 30 }
    }
});

type StringDiff = Extract<Diff, { readonly kind: 'string'; }>;

function stringDiff(removed: readonly string[], added: readonly string[]): StringDiff {
    return {
        kind: 'string',
        expected: '',
        actual: '',
        hunks: [ { expectedStart: 1, actualStart: 1, removed, added } ]
    };
}

export const testNode = suite('brief failure excerpts', [
    test('finds a useful nested check after an equal pair', function (scope) {
        const excerpt = briefFailureExcerpt({
            kind: 'assertion',
            checks: [ { ...leaf, kind: 'composite', children: [ { ...leaf, actual: leaf.expected }, leaf ] } ]
        }, oneLine);
        scope.assert.deepEqual(excerpt, [ 'expected: 42 | actual: 19' ]);
        return scope.assert.collect();
    }),
    test('suppresses excerpts for composite checks with no distinguishing operands', function (scope) {
        const excerpt = briefFailureExcerpt({
            kind: 'assertion',
            checks: [ { ...leaf, kind: 'composite', children: [ { ...leaf, actual: leaf.expected } ] } ]
        }, context);
        scope.assert.deepEqual(excerpt, []);
        return scope.assert.collect();
    }),
    test('uses resource check operands and reports when the rendering budget hides them', function (scope) {
        const excerpt = briefFailureExcerpt({
            kind: 'resource-check',
            resource: 'database',
            owner: { run: 'run', id: 'owner', scope: 'per-case' },
            interval: { kind: 'attempt', work: followUpWork, attempt: { index: 0 } },
            failures: [ { target: null, check: leaf } ]
        }, tiny);
        scope.assert.deepEqual(excerpt, [ '~' ]);
        return scope.assert.collect();
    }),
    table({
        title: 'selects and bounds string hunks',
        cases: [
            {
                name: 'changed pair',
                diff: stringDiff([ 'before\u{1B}' ], [ 'after' ]),
                expected: [ String.raw`- before\u{1b} | + after` ]
            },
            {
                name: 'omitted changes',
                diff: stringDiff([ 'before', 'extra' ], [ 'after' ]),
                expected: [ '- before | + after …' ]
            },
            { name: 'addition', diff: stringDiff([], [ 'added' ]), expected: [ 'string hunk expected 1, actual 1 …' ] },
            {
                name: 'removal',
                diff: stringDiff([ 'removed' ], []),
                expected: [ 'string hunk expected 1, actual 1 …' ]
            },
            { name: 'empty diff', diff: { ...stringDiff([], []), hunks: [] }, expected: [] }
        ],
        caseTitle({ name }) {
            return name;
        },
        test(scope) {
            const { diff, expected } = scope.parameters;
            const excerpt = briefFailureExcerpt({ kind: 'assertion', checks: [ { ...leaf, diff } ] }, oneLine);
            scope.assert.deepEqual(excerpt, expected);
            return scope.assert.collect();
        }
    }),
    test('bounds multi-line structured diffs', function (scope) {
        const operation = { operation: 'replace', path: [], from: leaf.expected, to: leaf.actual } as const;
        const failure = {
            kind: 'assertion',
            checks: [ { ...leaf, diff: { kind: 'object', operations: [ operation, operation, operation ] } } ]
        } as const;
        const excerpt = briefFailureExcerpt(failure, clipsEachLine);
        scope.assert.equal(excerpt.length, 3);
        scope.assert.true(Buffer.byteLength(excerpt.join('\n')) <= 30);
        scope.assert.deepEqual(
            briefFailureExcerpt(failure, oneLine).map(function omitted(line) {
                return line.endsWith('…');
            }),
            [ true ]
        );
        return scope.assert.collect();
    })
]);
