type MismatchLocation = { readonly kind: 'property'; readonly key: PropertyKey; } |
    { readonly kind: 'index'; readonly index: number; };
type MismatchOperands = { readonly actual: unknown; readonly expected: unknown; };
export type ComparisonMismatch =
    (MismatchOperands & {
        readonly operation: 'replace' | 'add' | 'remove' | 'missing-property' | 'missing-index';
        readonly path: readonly MismatchLocation[] | null;
    }) |
    { readonly operation: 'missing-entry'; readonly key: unknown; readonly expected: unknown; } |
    { readonly operation: 'missing-member'; readonly expected: unknown; };
export type ComparisonState = {
    readonly captureMismatch: boolean;
    mismatch: ComparisonMismatch | null;
    readonly actualToExpected: WeakMap<WeakKey, WeakKey>;
    readonly expectedToActual: WeakMap<WeakKey, WeakKey>;
};

export function createComparisonState(captureMismatch: boolean): ComparisonState {
    return {
        captureMismatch,
        mismatch: null,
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
