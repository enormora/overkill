import type { RunnerError } from '../engine/run-result.ts';

export type RuntimeCapabilityPolicyEnvironment = Readonly<Record<string, string | undefined>>;

type EnvironmentSnapshot = {
    readonly entries: readonly (readonly [string, string])[];
    readonly object: unknown;
};

type StorageSnapshot = {
    readonly entries: readonly (readonly [string, string])[];
    readonly object: WebStorageLike | null;
};

export type WebStorageLike = {
    readonly length: number;
    readonly getItem: (key: string) => string | null;
    readonly key: (index: number) => string | null;
};

export type RuntimeCapabilityPolicyDependencies<Environment = unknown> = {
    readonly observeIpcListeners: (record: (message: string) => void) => () => void;
    readonly observeProcessExit: (record: (message: string) => RunnerError) => () => void;
    readonly readEnvironment: () => Environment;
    readonly readStorage: (name: 'localStorage' | 'sessionStorage') => WebStorageLike | null;
};

type RuntimeSnapshots = {
    readonly environment: EnvironmentSnapshot;
    readonly localStorage: StorageSnapshot;
    readonly sessionStorage: StorageSnapshot;
};

function isPopulatedEnvironmentEntry(entry: readonly [string, unknown]): entry is [string, string] {
    return typeof entry[1] === 'string';
}

function environmentEntries(environment: unknown): readonly [string, string][] | null {
    if (typeof environment !== 'object' || environment === null) {
        return null;
    }

    const entries: readonly [string, unknown][] = Object.entries(environment);
    const populated: [string, string][] = [];
    for (const entry of entries) {
        if (isPopulatedEnvironmentEntry(entry)) {
            populated.push(entry);
        } else if (entry[1] !== undefined) {
            return null;
        }
    }

    return populated;
}

function environmentSnapshot(dependencies: RuntimeCapabilityPolicyDependencies): EnvironmentSnapshot {
    const environment = dependencies.readEnvironment();
    const entries = environmentEntries(environment);
    return entries === null ? { entries: [], object: {} } : { entries, object: environment };
}

export function isRuntimeCapabilityPolicyEnvironment(
    value: unknown
): value is RuntimeCapabilityPolicyEnvironment {
    return typeof value === 'object' &&
        value !== null &&
        Object.values(value).every(function validEnvironmentValue(entry) {
            return typeof entry === 'string' || entry === undefined;
        });
}

export function isWebStorageLike(value: unknown): value is WebStorageLike {
    if (typeof value !== 'object' || value === null) {
        return false;
    }

    const length: unknown = Reflect.get(value, 'length');
    const getItem: unknown = Reflect.get(value, 'getItem');
    const key: unknown = Reflect.get(value, 'key');

    return typeof length === 'number' &&
        typeof getItem === 'function' &&
        typeof key === 'function';
}

const emptyStorageEntries: StorageSnapshot['entries'] = [];
const missingStorage: StorageSnapshot = { entries: emptyStorageEntries, object: null };

function storageSnapshot(
    dependencies: RuntimeCapabilityPolicyDependencies,
    name: 'localStorage' | 'sessionStorage'
): StorageSnapshot {
    const storage = dependencies.readStorage(name);

    if (!isWebStorageLike(storage)) {
        return missingStorage;
    }
    const { length } = storage;
    if (length === 0) {
        return { entries: emptyStorageEntries, object: storage };
    }

    const entries: readonly [string, string][] = Array
        .from({ length }, function toStorageEntry(
            _unusedValue,
            index
        ): [string, string] | null {
            const key = storage.key(index);

            return key === null ? null : [ key, storage.getItem(key) ?? '' ];
        })
        .filter(function isEntry(entry): entry is [string, string] {
            return entry !== null;
        })
        .toSorted(function compareStorageEntries(first, second) {
            return first[0].localeCompare(second[0]);
        });

    return {
        entries,
        object: storage
    };
}

function entriesChanged(
    before: readonly (readonly [string, string])[],
    after: readonly (readonly [string, string])[]
): boolean {
    if (before.length !== after.length) {
        return true;
    }

    return before.some(function changed(entry, index) {
        const afterEntry = after[index];

        return afterEntry?.[0] !== entry[0] || afterEntry[1] !== entry[1];
    });
}

function compareEnvironmentKeys(first: readonly [string, string], second: readonly [string, string]): number {
    return first[0].localeCompare(second[0]);
}

function environmentChanged(before: RuntimeSnapshots, after: RuntimeSnapshots): boolean {
    if (before.environment.object !== after.environment.object) {
        return true;
    }
    const previous = before.environment.entries;
    const current = after.environment.entries;
    if (previous.length !== current.length) {
        return true;
    }
    return entriesChanged(previous, current) &&
        entriesChanged(previous.toSorted(compareEnvironmentKeys), current.toSorted(compareEnvironmentKeys));
}

function localStorageChanged(before: RuntimeSnapshots, after: RuntimeSnapshots): boolean {
    return before.localStorage.object !== after.localStorage.object ||
        entriesChanged(before.localStorage.entries, after.localStorage.entries);
}

function sessionStorageChanged(before: RuntimeSnapshots, after: RuntimeSnapshots): boolean {
    return before.sessionStorage.object !== after.sessionStorage.object ||
        entriesChanged(before.sessionStorage.entries, after.sessionStorage.entries);
}

function takeSnapshots(dependencies: RuntimeCapabilityPolicyDependencies): RuntimeSnapshots {
    return {
        environment: environmentSnapshot(dependencies),
        localStorage: storageSnapshot(dependencies, 'localStorage'),
        sessionStorage: storageSnapshot(dependencies, 'sessionStorage')
    };
}

export type RuntimeSnapshotChange = 'environment' | 'localStorage' | 'sessionStorage';

export type RuntimeSnapshotCheckpoints = {
    readonly observe: <Value>(key: string, run: () => Promise<Value>) => Promise<Value>;
    readonly check: (key: string) => void;
};

type SnapshotComparison = readonly [
    RuntimeSnapshotChange,
    (before: RuntimeSnapshots, after: RuntimeSnapshots) => boolean
];
const snapshotComparisons: readonly SnapshotComparison[] = [
    [ 'environment', environmentChanged ],
    [ 'localStorage', localStorageChanged ],
    [ 'sessionStorage', sessionStorageChanged ]
];

export function createSnapshotCheckpoints(
    dependencies: RuntimeCapabilityPolicyDependencies,
    record: (change: RuntimeSnapshotChange) => void
): RuntimeSnapshotCheckpoints {
    const snapshots = new Map<string, RuntimeSnapshots>();
    function check(key: string): void {
        const before = snapshots.get(key);
        if (before === undefined) {
            return;
        }
        const after = takeSnapshots(dependencies);
        for (const [ change, changed ] of snapshotComparisons) {
            if (changed(before, after)) {
                record(change);
            }
        }
        snapshots.set(key, after);
    }
    return {
        check,
        async observe(key, run) {
            if (snapshots.has(key)) {
                return await run();
            }
            snapshots.set(key, takeSnapshots(dependencies));
            try {
                return await run();
            } finally {
                check(key);
                snapshots.delete(key);
            }
        }
    };
}
