import { createComparisonState, type ComparisonContext, type ComparisonMode } from './comparison-state.ts';

type RawMapEntry = {
    readonly key: unknown;
    readonly value: unknown;
};

function mapEntries(value: ReadonlyMap<unknown, unknown>): readonly RawMapEntry[] {
    return Array.from(value, function toEntry([ key, entryValue ]) {
        return { key, value: entryValue };
    });
}

function setValues(value: ReadonlySet<unknown>): readonly unknown[] {
    return Array.from(value);
}

function matchedMapIndex(
    actualEntries: readonly RawMapEntry[],
    expectedEntry: RawMapEntry,
    matchedActualIndexes: ReadonlySet<number>,
    context: ComparisonContext
): number {
    return actualEntries.findIndex(function matchesEntry(actualEntry, index) {
        return !matchedActualIndexes.has(index) &&
            context.compare(actualEntry.key, expectedEntry.key, createComparisonState(false), 'exact') &&
            context.compare(actualEntry.value, expectedEntry.value, createComparisonState(false), context.mode);
    });
}

function mapSizeMatches(
    actualEntries: readonly RawMapEntry[],
    expectedEntries: readonly RawMapEntry[],
    mode: ComparisonMode
): boolean {
    return mode === 'partial' || actualEntries.length === expectedEntries.length;
}

export function compareMaps(
    actual: ReadonlyMap<unknown, unknown>,
    expected: ReadonlyMap<unknown, unknown>,
    context: ComparisonContext
): boolean {
    const actualEntries = mapEntries(actual);
    const expectedEntries = mapEntries(expected);
    const matchedActualIndexes = new Set<number>();

    return mapSizeMatches(actualEntries, expectedEntries, context.mode) &&
        expectedEntries.every(function entryMatches(expectedEntry) {
            const matchIndex = matchedMapIndex(actualEntries, expectedEntry, matchedActualIndexes, context);
            const actualEntry = actualEntries[matchIndex];
            const matched = actualEntry !== undefined &&
                context.compare(actualEntry.key, expectedEntry.key, context.state, 'exact') &&
                context.compare(actualEntry.value, expectedEntry.value, context.state, context.mode);

            if (matched) {
                matchedActualIndexes.add(matchIndex);
            } else if (context.state.captureMismatch && context.state.readMismatch() === null) {
                context.state.retainMismatch({
                    operation: 'missing-entry',
                    key: expectedEntry.key,
                    expected: expectedEntry.value
                });
            }

            return matched;
        });
}

function matchedSetIndex(
    actualValues: readonly unknown[],
    expectedValue: unknown,
    matchedActualIndexes: ReadonlySet<number>,
    context: ComparisonContext
): number {
    return actualValues.findIndex(function matchesValue(actualValue, index) {
        return !matchedActualIndexes.has(index) &&
            context.compare(actualValue, expectedValue, createComparisonState(false), context.mode);
    });
}

function setSizeMatches(
    actualValues: readonly unknown[],
    expectedValues: readonly unknown[],
    mode: ComparisonMode
): boolean {
    return mode === 'partial' || actualValues.length === expectedValues.length;
}

export function compareSets(
    actual: ReadonlySet<unknown>,
    expected: ReadonlySet<unknown>,
    context: ComparisonContext
): boolean {
    const actualValues = setValues(actual);
    const expectedValues = setValues(expected);
    const matchedActualIndexes = new Set<number>();

    return setSizeMatches(actualValues, expectedValues, context.mode) &&
        expectedValues.every(function valueMatches(expectedValue) {
            const matchIndex = matchedSetIndex(actualValues, expectedValue, matchedActualIndexes, context);
            const actualValue = actualValues[matchIndex];
            const matched = context.compare(actualValue, expectedValue, context.state, context.mode);

            if (matched) {
                matchedActualIndexes.add(matchIndex);
            } else if (context.state.captureMismatch && context.state.readMismatch() === null) {
                context.state.retainMismatch({ operation: 'missing-member', expected: expectedValue });
            }

            return matched;
        });
}
