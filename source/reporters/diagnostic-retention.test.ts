import { suite, test } from '@overkill-dev/test';
import { serializeValueWithBudget } from '../compare/serialized-value.ts';
import { defaultSerializationBudget } from '../compare/serialized-value-shape.ts';
import { captureDiagnosticContent } from './brief-diagnostic-content.ts';
import { formatDiff } from './line-failure-rendering.ts';
import {
    formatMultilineSerializedValue,
    formatSerializedValue,
    truncateDisplayText
} from './serialized-value-rendering.ts';

const groupingBudget = 4096;
const entryBudget = 16;

export const testNode = suite('Diagnostic retention and rendering', [
    test('only groups complete evidence that fits the comparison budget', function (scope) {
        const withSymbol = { [Symbol('hidden')]: true };
        const extraProperty = Object.assign([ 'visible' ], { extra: 'unexpected' });
        const overBudget = { ['long'.repeat(groupingBudget)]: true };
        const incomplete = [ withSymbol, extraProperty, overBudget, '[serialization omitted: accessor property]' ];
        scope.assert.deepEqual(
            incomplete.map(function groupPreview(value) {
                return captureDiagnosticContent(value, groupingBudget);
            }),
            [ null, null, null, null ]
        );
        return scope.assert.collect();
    }),
    test('distinguishes scalar identities but will not read beyond the grouping budget', function (scope) {
        const group = [ 0, -0, 0n, undefined, null ].map(function groupValue(value) {
            return captureDiagnosticContent(value, groupingBudget);
        });
        scope.assert.deepEqual(group, [
            '["number","0"]',
            '["number","-0"]',
            '["bigint","0"]',
            '["undefined"]',
            '["null"]'
        ]);
        scope.assert.deepEqual(
            [
                captureDiagnosticContent(0n, entryBudget),
                captureDiagnosticContent(2n ** 1024n, entryBudget * 2),
                captureDiagnosticContent('text beyond budget', entryBudget),
                captureDiagnosticContent([ 1 ], entryBudget)
            ],
            [ null, null, null, null ]
        );
        return scope.assert.collect();
    }),
    test('declines grouping for structures deeper than the evidence limit', function (scope) {
        let nested: unknown = true;
        for (let depth = 0; depth < 65; depth += 1) {
            nested = [ nested ];
        }
        scope.assert.equal(captureDiagnosticContent(nested, groupingBudget), null);
        return scope.assert.collect();
    }),
    test('separates serialized collection omission from display truncation', function (scope) {
        const budget = { ...defaultSerializationBudget, arrayEntries: 1, objectEntries: 0 };
        const array = serializeValueWithBudget([ 1, 2 ], budget);
        const map = serializeValueWithBudget(new Map([ [ 'key', null ] ]), budget);
        scope.assert.deepEqual(
            [ formatSerializedValue(array), formatSerializedValue(map) ],
            [ '[1, ... serialization omitted (array-entries)]', 'Map(1) (serialization omitted: object-entries)' ]
        );
        scope.assert.equal(truncateDisplayText('é猫', 3), 'é\n... rendering truncated after 3 bytes');
        return scope.assert.collect();
    }),
    test('renders an empty typed object differently from a truncated one', function (scope) {
        const empty = { kind: 'object', constructorName: 'Record', entries: [], truncation: null } as const;
        const partial = { ...empty, truncation: { reason: 'object-entries', budget: 0 } } as const;
        scope.assert.deepEqual(
            [
                formatSerializedValue(empty),
                formatMultilineSerializedValue(empty),
                formatMultilineSerializedValue(partial)
            ],
            [ 'Record {}', 'Record {}', 'Record {\n  …\n}' ]
        );
        return scope.assert.collect();
    }),
    test('renders a missing diff preview without fabricating a mismatch', function (scope) {
        scope.assert.deepEqual(
            formatDiff({
                kind: 'partial',
                preview: null,
                omission: { stage: 'serialization', reason: 'diff-input', limit: 1 }
            }),
            [ '... serialization omitted (diff-input)' ]
        );
        return scope.assert.collect();
    })
]);
