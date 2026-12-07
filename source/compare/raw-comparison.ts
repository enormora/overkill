import { compareMaps, compareSets } from './raw-collection-comparison.ts';
import {
    createComparisonState,
    isLocatedMismatch,
    objectPairStatus,
    type ComparisonState,
    type ComparisonContext,
    type ComparisonMode,
    type ComparisonMismatch
} from './comparison-state.ts';
import {
    byteSourcePair,
    isDateValue,
    isErrorValue,
    isMapCandidate,
    isOpaqueIdentityValue,
    isRegExpValue,
    isSetCandidate,
    mapPair,
    prototypeOf,
    setPair,
    type ByteSource
} from './value-classification.ts';

type BinaryReference = ArrayBuffer | ArrayBufferView;
type BuiltInReference = Date | Error | Promise<unknown> | RegExp;
type CollectionReference = ReadonlyMap<unknown, unknown> | ReadonlySet<unknown>;
type WeakCollectionReference = WeakMap<Record<string, unknown>, unknown> | WeakSet<Record<string, unknown>>;
type StrongReference = BinaryReference | BuiltInReference | CollectionReference;
type ReferenceValue = Readonly<Record<string, unknown>> | StrongReference | WeakCollectionReference;

export type RawProperty = {
    readonly key: PropertyKey;
    readonly value: unknown;
};

type ReferenceComparison = (
    actual: ReferenceValue,
    expected: ReferenceValue,
    context: ComparisonContext
) => boolean | null;

function keyText(key: PropertyKey): string {
    return typeof key === 'symbol' ? key.toString() : String(key);
}

function safePropertyDescriptor(value: ReferenceValue, key: PropertyKey): PropertyDescriptor | undefined {
    try {
        return Object.getOwnPropertyDescriptor(value, key);
    } catch {
        return undefined;
    }
}

function sortedKeys(value: ReferenceValue): readonly PropertyKey[] | null {
    try {
        const descriptors = Object.getOwnPropertyDescriptors(value);

        return Reflect
            .ownKeys(descriptors)
            .filter(function enumerableDataKey(key) {
                const descriptor = Object.getOwnPropertyDescriptor(value, key);

                return descriptor?.enumerable === true;
            })
            .toSorted(function compareKeys(first, second) {
                return keyText(first).localeCompare(keyText(second));
            });
    } catch {
        return null;
    }
}

export function rawProperty(value: ReferenceValue, key: PropertyKey): RawProperty {
    const descriptor = safePropertyDescriptor(value, key);

    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
        return {
            key,
            value: { accessor: true }
        };
    }

    return { key, value: descriptor.value };
}

function bytesFrom(value: ByteSource): readonly number[] {
    if (value instanceof ArrayBuffer) {
        return Array.from(new Uint8Array(value));
    }

    return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
}

function compareBytes(actual: ByteSource, expected: ByteSource): boolean {
    const actualBytes = bytesFrom(actual);
    const expectedBytes = bytesFrom(expected);

    return actualBytes.length === expectedBytes.length &&
        actualBytes.every(function sameByte(actualByte, index) {
            return actualByte === expectedBytes[index];
        });
}

function primitiveOrFunction(value: unknown): boolean {
    return value === null || typeof value !== 'object';
}

function compareSeenObjects(actual: ReferenceValue, expected: ReferenceValue, state: ComparisonState): boolean | null {
    const pairStatus = objectPairStatus(actual, expected, state);

    if (pairStatus === 'seen') {
        return true;
    }

    return pairStatus === 'topology-mismatch' ? false : null;
}

function objectKeyCountMatches(
    actualKeys: readonly PropertyKey[],
    expectedKeys: readonly PropertyKey[],
    mode: ComparisonMode
): boolean {
    return mode === 'partial' || actualKeys.length === expectedKeys.length;
}

type LocatedMismatch = Extract<ComparisonMismatch, { readonly path: unknown; }>;
type MismatchLocation = NonNullable<LocatedMismatch['path']>[number];
type ComparedArrays = { readonly actual: readonly unknown[]; readonly expected: readonly unknown[]; };
type ComparedObjects = { readonly actual: ReferenceValue; readonly expected: ReferenceValue; };
type ComparedKeys = { readonly actual: readonly PropertyKey[]; readonly expected: readonly PropertyKey[]; };
const maximumMismatchDepth = 64;
const maximumKeyWitnesses = 64;

function extendMismatch(state: ComparisonState, child: ComparisonMismatch, observed: LocatedMismatch): void {
    if (isLocatedMismatch(child) && child.path !== null && observed.path !== null) {
        const path = child.path.length < maximumMismatchDepth ? [ ...observed.path, ...child.path ] : null;
        state.retainMismatch({ ...child, path });
    }
}

function rememberMismatch(passed: boolean, state: ComparisonState, observed: LocatedMismatch): boolean {
    if (!passed && state.captureMismatch) {
        const child = state.readMismatch();
        if (child === null) {
            state.retainMismatch(observed);
        } else {
            extendMismatch(state, child, observed);
        }
    }
    return passed;
}

function readArrayEntry(value: readonly unknown[], index: number): unknown {
    return Object.getOwnPropertyDescriptor(value, index)?.value;
}

function arrayLengthMismatch(values: ComparedArrays, context: ComparisonContext): boolean {
    if (!context.state.captureMismatch) {
        return false;
    }
    const { actual, expected } = values;
    const index = Math.min(actual.length, expected.length);
    const path: readonly MismatchLocation[] = [ { kind: 'index', index } ];
    if (actual.length > expected.length) {
        return rememberMismatch(false, context.state, {
            path,
            actual: readArrayEntry(actual, index),
            expected: undefined,
            operation: 'add'
        });
    }
    const operation = context.mode === 'partial' ? 'missing-index' : 'remove';
    return rememberMismatch(false, context.state, {
        path,
        actual: undefined,
        expected: readArrayEntry(expected, index),
        operation
    });
}

function comparePresentArraySlot(values: ComparedArrays, context: ComparisonContext, index: number): boolean {
    const actual = values.actual[index];
    const expected = values.expected[index];
    const passed = context.compare(actual, expected, context.state, context.mode);
    return rememberMismatch(passed, context.state, {
        path: [ { kind: 'index', index } ],
        actual,
        expected,
        operation: 'replace'
    });
}

function compareArraySlot(values: ComparedArrays, context: ComparisonContext, index: number): boolean {
    const hasActual = Object.hasOwn(values.actual, index);
    const path: readonly MismatchLocation[] = [ { kind: 'index', index } ];
    if (!Object.hasOwn(values.expected, index)) {
        return !hasActual ||
            rememberMismatch(false, context.state, {
                path,
                actual: readArrayEntry(values.actual, index),
                expected: undefined,
                operation: 'add'
            });
    }
    if (!hasActual) {
        const operation = context.mode === 'partial' ? 'missing-index' : 'remove';
        return rememberMismatch(false, context.state, {
            path,
            actual: undefined,
            expected: values.expected[index],
            operation
        });
    }
    return comparePresentArraySlot(values, context, index);
}

function compareArrays(actual: readonly unknown[], expected: readonly unknown[], context: ComparisonContext): boolean {
    const exactLengthMismatch = context.mode === 'exact' && actual.length !== expected.length;
    const partialLengthMismatch = context.mode === 'partial' && actual.length < expected.length;
    const values = { actual, expected };
    if (exactLengthMismatch || partialLengthMismatch) {
        return arrayLengthMismatch(values, context);
    }
    return Array.from({ length: expected.length }).every(function itemMatches(_unusedValue, index) {
        return compareArraySlot(values, context, index);
    });
}

function firstUnequalKey(keys: ComparedKeys, adding: boolean): PropertyKey | undefined {
    const longer = adding ? keys.actual : keys.expected;
    const shorter = adding ? keys.expected : keys.actual;
    if (shorter.length >= maximumKeyWitnesses) {
        return undefined;
    }
    return longer.slice(0, shorter.length + 1).find(function uniqueKey(candidate) {
        return !shorter.includes(candidate);
    });
}

function reportUnequalKeys(values: ComparedObjects, keys: ComparedKeys, context: ComparisonContext): boolean {
    if (!context.state.captureMismatch) {
        return false;
    }
    const adding = keys.actual.length > keys.expected.length;
    const key = firstUnequalKey(keys, adding);
    if (key === undefined) {
        return false;
    }
    const { value } = rawProperty(adding ? values.actual : values.expected, key);
    const path = [ { kind: 'property', key } ] as const;
    return rememberMismatch(
        false,
        context.state,
        adding
            ? { path, actual: value, expected: undefined, operation: 'add' }
            : { path, actual: undefined, expected: value, operation: 'remove' }
    );
}

function compareObjects(actual: ReferenceValue, expected: ReferenceValue, context: ComparisonContext): boolean {
    const actualKeys = sortedKeys(actual);
    const expectedKeys = sortedKeys(expected);
    if (actualKeys === null || expectedKeys === null) {
        return false;
    }
    if (!objectKeyCountMatches(actualKeys, expectedKeys, context.mode)) {
        return reportUnequalKeys({ actual, expected }, { actual: actualKeys, expected: expectedKeys }, context);
    }
    return expectedKeys.every(function propertyMatches(key) {
        const expectedValue = rawProperty(expected, key).value;
        const path: readonly MismatchLocation[] = [ { kind: 'property', key } ];
        if (!actualKeys.includes(key)) {
            const operation = context.mode === 'partial' ? 'missing-property' : 'remove';
            return rememberMismatch(false, context.state, {
                path,
                actual: undefined,
                expected: expectedValue,
                operation
            });
        }
        const actualValue = rawProperty(actual, key).value;
        const passed = context.compare(actualValue, expectedValue, context.state, context.mode);
        return rememberMismatch(passed, context.state, {
            path,
            actual: actualValue,
            expected: expectedValue,
            operation: 'replace'
        });
    });
}

function compareErrors(
    actual: Error,
    expected: Error,
    context: ComparisonContext
): boolean {
    const actualName = actual.name;
    const expectedName = expected.name;
    if (actualName !== expectedName) {
        return rememberMismatch(false, context.state, {
            path: [ { kind: 'property', key: 'name' } ],
            actual: actualName,
            expected: expectedName,
            operation: 'replace'
        });
    }
    const actualMessage = actual.message;
    const expectedMessage = expected.message;
    if (actualMessage !== expectedMessage) {
        return rememberMismatch(false, context.state, {
            path: [ { kind: 'property', key: 'message' } ],
            actual: actualMessage,
            expected: expectedMessage,
            operation: 'replace'
        });
    }
    return compareObjects(actual, expected, context);
}

function firstReferenceResult(
    comparisons: readonly ReferenceComparison[],
    actual: ReferenceValue,
    expected: ReferenceValue,
    context: ComparisonContext
): boolean {
    for (const comparison of comparisons) {
        const comparisonResult = comparison(actual, expected, context);

        if (comparisonResult !== null) {
            return comparisonResult;
        }
    }

    return false;
}

const exactReferenceComparisons: readonly ReferenceComparison[] = [
    function compareArrayValues(actual, expected, context) {
        if (!Array.isArray(actual) && !Array.isArray(expected)) {
            return null;
        }

        return Array.isArray(actual) && Array.isArray(expected) && compareArrays(actual, expected, context);
    },
    function compareByteValues(actual, expected) {
        const pair = byteSourcePair(actual, expected);

        return pair === null ? null : compareBytes(pair.actual, pair.expected);
    },
    function compareDateValues(actual, expected) {
        return isDateValue(actual) || isDateValue(expected)
            ? isDateValue(actual) && isDateValue(expected) && Object.is(actual.getTime(), expected.getTime())
            : null;
    },
    function compareRegExpValues(actual, expected) {
        if (!isRegExpValue(actual) && !isRegExpValue(expected)) {
            return null;
        }

        return isRegExpValue(actual) && isRegExpValue(expected) &&
            actual.source === expected.source &&
            actual.flags === expected.flags;
    },
    function compareErrorValues(actual, expected, context) {
        return isErrorValue(actual) || isErrorValue(expected)
            ? isErrorValue(actual) && isErrorValue(expected) && compareErrors(actual, expected, context)
            : null;
    },
    function compareOpaqueValues(actual, expected) {
        return isOpaqueIdentityValue(actual) || isOpaqueIdentityValue(expected) ? false : null;
    },
    function compareMapValues(actual, expected, context) {
        const pair = mapPair(actual, expected);

        return isMapCandidate(actual) || isMapCandidate(expected)
            ? pair !== null && compareMaps(pair.actual, pair.expected, context)
            : null;
    },
    function compareSetValues(actual, expected, context) {
        const pair = setPair(actual, expected);

        return isSetCandidate(actual) || isSetCandidate(expected)
            ? pair !== null && compareSets(pair.actual, pair.expected, context)
            : null;
    },
    function compareObjectValues(actual, expected, context) {
        return prototypeOf(actual) === prototypeOf(expected) &&
            compareObjects(actual, expected, context);
    }
];

const partialReferenceComparisons: readonly ReferenceComparison[] = [
    function compareArrayValues(actual, expected, context) {
        return Array.isArray(expected)
            ? Array.isArray(actual) && compareArrays(actual, expected, context)
            : null;
    },
    function compareByteValues(actual, expected) {
        const pair = byteSourcePair(actual, expected);

        return pair === null ? null : compareBytes(pair.actual, pair.expected);
    },
    function compareDateValues(actual, expected) {
        return isDateValue(expected)
            ? isDateValue(actual) && Object.is(actual.getTime(), expected.getTime())
            : null;
    },
    function compareRegExpValues(actual, expected) {
        return isRegExpValue(expected)
            ? isRegExpValue(actual) && actual.source === expected.source && actual.flags === expected.flags
            : null;
    },
    function compareErrorValues(actual, expected, context) {
        return isErrorValue(expected)
            ? isErrorValue(actual) && compareErrors(actual, expected, context)
            : null;
    },
    function compareOpaqueValues(actual, expected) {
        return isOpaqueIdentityValue(actual) || isOpaqueIdentityValue(expected) ? false : null;
    },
    function compareMapValues(actual, expected, context) {
        const pair = mapPair(actual, expected);

        return isMapCandidate(expected)
            ? pair !== null && compareMaps(pair.actual, pair.expected, context)
            : null;
    },
    function compareSetValues(actual, expected, context) {
        const pair = setPair(actual, expected);

        return isSetCandidate(expected)
            ? pair !== null && compareSets(pair.actual, pair.expected, context)
            : null;
    },
    compareObjects
];

function isReferenceValue(value: unknown): value is ReferenceValue {
    return value !== null && typeof value === 'object';
}

function compareReferences(actual: ReferenceValue, expected: ReferenceValue, context: ComparisonContext): boolean {
    const seen = compareSeenObjects(actual, expected, context.state);

    if (seen !== null) {
        return seen;
    }

    const comparisons = context.mode === 'exact' ? exactReferenceComparisons : partialReferenceComparisons;

    return firstReferenceResult(comparisons, actual, expected, context);
}

function compareRaw(actual: unknown, expected: unknown, state: ComparisonState, mode: ComparisonMode): boolean {
    if (Object.is(actual, expected)) {
        return true;
    }

    if (primitiveOrFunction(actual) || primitiveOrFunction(expected)) {
        return false;
    }

    return isReferenceValue(actual) && isReferenceValue(expected)
        ? compareReferences(actual, expected, { compare: compareRaw, mode, state })
        : false;
}

export function compareExactly(actual: unknown, expected: unknown): boolean {
    return compareRaw(actual, expected, createComparisonState(false), 'exact');
}

export function comparePartially(actual: unknown, expected: unknown): boolean {
    return compareRaw(actual, expected, createComparisonState(false), 'partial');
}

type ComparisonObservation = { readonly passed: boolean; readonly mismatch: ComparisonMismatch | null; };

export function compareWithMismatch(
    actual: unknown,
    expected: unknown,
    mode: ComparisonMode
): ComparisonObservation {
    const state = createComparisonState(true);
    const passed = compareRaw(actual, expected, state, mode);
    return { passed, mismatch: passed ? null : state.readMismatch() };
}
