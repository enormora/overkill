type MismatchLocation =
    { readonly kind: 'index'; readonly index: number; } |
    { readonly kind: 'property'; readonly key: PropertyKey; };
type MismatchOperands = { readonly actual: unknown; readonly expected: unknown; };
export type ComparisonMismatch =
    { readonly operation: 'missing-entry'; readonly key: unknown; readonly expected: unknown; } |
    { readonly operation: 'missing-member'; readonly expected: unknown; } |
    MismatchOperands & {
        readonly operation: 'add' | 'missing-index' | 'missing-property' | 'remove' | 'replace';
        readonly path: readonly MismatchLocation[] | null;
    };
export type ComparisonState = {
    readonly captureMismatch: boolean;
    readonly readMismatch: () => ComparisonMismatch | null;
    readonly retainMismatch: (value: ComparisonMismatch) => void;
    readonly actualToExpected: WeakMap<WeakKey, WeakKey>;
    readonly expectedToActual: WeakMap<WeakKey, WeakKey>;
};

export function createComparisonState(captureMismatch: boolean): ComparisonState {
    let mismatch: ComparisonMismatch | null = null;
    return {
        captureMismatch,
        readMismatch() {
            return mismatch;
        },
        retainMismatch(value) {
            mismatch = value;
        },
        actualToExpected: new WeakMap<WeakKey, WeakKey>(),
        expectedToActual: new WeakMap<WeakKey, WeakKey>()
    };
}

export function objectPairStatus(
    actual: WeakKey,
    expected: WeakKey,
    state: ComparisonState
): 'new' | 'seen' | 'topology-mismatch' {
    const previousExpected = state.actualToExpected.get(actual);
    const previousActual = state.expectedToActual.get(expected);

    if (previousExpected === expected && previousActual === actual) {
        return 'seen';
    }

    if (previousExpected !== undefined || previousActual !== undefined) {
        return 'topology-mismatch';
    }

    state.actualToExpected.set(actual, expected);
    state.expectedToActual.set(expected, actual);

    return 'new';
}

export function isLocatedMismatch(
    mismatch: ComparisonMismatch
): mismatch is Extract<ComparisonMismatch, { readonly path: unknown; }> {
    return mismatch.operation !== 'missing-entry' && mismatch.operation !== 'missing-member';
}

export type ComparisonMode = 'exact' | 'partial';

type RawComparator = (
    actual: unknown,
    expected: unknown,
    state: ComparisonState,
    mode: ComparisonMode
) => boolean;

export type ComparisonContext = {
    readonly compare: RawComparator;
    readonly mode: ComparisonMode;
    readonly state: ComparisonState;
};
