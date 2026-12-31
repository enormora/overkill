function requireWellKnownSymbol(value: unknown, name: 'asyncDispose' | 'dispose'): void {
    if (typeof value !== 'symbol') {
        throw new TypeError(`Runtime does not provide Symbol.${name}.`);
    }
}

export const asyncDisposeSymbol: typeof Symbol.asyncDispose = Symbol.asyncDispose;
requireWellKnownSymbol(asyncDisposeSymbol, 'asyncDispose');

export const disposeSymbol: typeof Symbol.dispose = Symbol.dispose;
requireWellKnownSymbol(disposeSymbol, 'dispose');
