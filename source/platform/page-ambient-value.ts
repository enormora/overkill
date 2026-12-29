import type { AmbientReach, AmbientValue } from './platform.ts';

type ProvidedValue<Value> = { readonly value: Value; };

type ProvidedValues<Value> = {
    readonly add: (provided: ProvidedValue<Value>) => void;
    readonly latest: () => ProvidedValue<Value> | undefined;
    readonly remove: (provided: ProvidedValue<Value>) => void;
};

export type PageRealm = Readonly<Record<PropertyKey, unknown>>;

function createProvidedValues<Value>(): ProvidedValues<Value> {
    const values = new Set<ProvidedValue<Value>>();
    return {
        add(provided) {
            values.add(provided);
        },
        latest() {
            return Array.from(values).at(-1);
        },
        remove(provided) {
            values.delete(provided);
        }
    };
}

function isProvidedValues<Value>(value: unknown): value is ProvidedValues<Value> {
    return typeof value === 'object' && value !== null && Object.hasOwn(value, 'latest');
}

function sharedProvidedValues<Value>(realm: PageRealm, key: symbol): ProvidedValues<Value> {
    const existing = realm[key];
    if (isProvidedValues<Value>(existing)) {
        return existing;
    }
    const created = createProvidedValues<Value>();
    Object.defineProperty(realm, key, { value: created });
    return created;
}

async function removeOnceSettled(operation: Promise<unknown>, remove: () => void): Promise<void> {
    try {
        await operation;
    } catch {
    } finally {
        remove();
    }
}

export function createPageAmbientValue<Value>(
    realm: PageRealm,
    key: symbol,
    reach: AmbientReach
): AmbientValue<Value> {
    const values = Symbol.keyFor(key) === undefined
        ? createProvidedValues<Value>()
        : sharedProvidedValues<Value>(realm, key);
    const settlements = new WeakMap<ProvidedValue<Value>, Promise<void>>();

    function run<Result>(provided: ProvidedValue<Value>, operation: () => Result): Result {
        const result = operation();
        if (reach === 'attempt' && result instanceof Promise) {
            settlements.set(
                provided,
                removeOnceSettled(result, function removeProvided() {
                    values.remove(provided);
                })
            );
        }
        return result;
    }

    return {
        read() {
            return values.latest()?.value;
        },
        runWith(value, operation) {
            const provided: ProvidedValue<Value> = { value };
            values.add(provided);
            try {
                return run(provided, operation);
            } finally {
                if (!settlements.has(provided)) {
                    values.remove(provided);
                }
            }
        }
    };
}
