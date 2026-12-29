import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import { defaultHistoryPolicy } from '../config/history-policy.ts';
import { createStorageLedger, type LedgerChange, type StorageLedger } from './storage-ledger.ts';
import { retainStorageOwner } from './storage-run-owner.ts';
import {
    createStorageLedgerStore,
    type StorageMaintenanceIntent,
    type StorageLedgerRuntime,
    type StorageLedgerStore
} from './storage-ledger-store.ts';

const root = path.resolve('/evidence');
const policy = { ...defaultHistoryPolicy, maxRunBytes: 16, maxStoreBytes: 64 };
const requested = { ...policy, maxRunBytes: 8, maxStoreBytes: 32 };
const writer = { host: 'runner', pid: 42 };
const initial = createStorageLedger(policy);

type LedgerStoreFixture = StorageLedgerStore & {
    readonly publishFromPeer: (serialized: string) => void;
};

function ledgerStore(initialContent: string | null, loss: Error | null): LedgerStoreFixture {
    let content = initialContent;
    let locked = false;
    const runtime: StorageLedgerRuntime = {
        files: {
            async read() {
                return content;
            },
            async write(_target, data) {
                content = data;
            }
        },
        async entries() {
            return [];
        },
        async inspect() {
            return null;
        },
        async lock(_target, _policy, compromised) {
            if (locked) {
                throw new Error('Ledger lock is already held.');
            }
            locked = true;
            if (loss !== null) {
                compromised(loss);
            }
            return async function release() {
                locked = false;
            };
        }
    };
    return {
        ...createStorageLedgerStore(runtime),
        publishFromPeer(serialized) {
            content = serialized;
        }
    };
}

function inspectLedger(ledger: StorageLedger): LedgerChange<StorageLedger> {
    return { ledger, value: ledger };
}

function maintenance(
    intent: StorageMaintenanceIntent
): Parameters<StorageLedgerStore['maintainStoragePolicy']>[0] {
    return {
        root,
        intent,
        policy: requested,
        writer,
        ownerExited() {
            return false;
        },
        async recover(ledger: StorageLedger) {
            return ledger;
        }
    };
}

async function compact(): Promise<string> {
    return 'compacted';
}

export const testNode = suite('storage ledger store', [
    test('initializes an empty store with the requested byte limits', async function (scope) {
        const store = ledgerStore(null, null);
        const ledger = await store.withStorageLedger(root, policy, inspectLedger);
        scope.assert.deepEqual([ ledger.maxRunBytes, ledger.maxStoreBytes ], [ 16, 64 ]);
        return scope.assert.collect();
    }),
    test('reuses the published immutable ledger when the stored content matches', async function (scope) {
        const store = ledgerStore(null, null);
        const first = await store.withStorageLedger(root, policy, inspectLedger);
        const next = await store.withStorageLedger(root, policy, inspectLedger);
        scope.assert.equal(next.files, first.files);
        return scope.assert.collect();
    }),
    test('reloads a peer’s changes before admitting storage', async function (scope) {
        const store = ledgerStore(null, null);
        const first = await store.withStorageLedger(root, policy, inspectLedger);
        store.publishFromPeer(JSON.stringify({ ...first, bytes: 42 }));
        const next = await store.withStorageLedger(root, policy, inspectLedger);
        scope.assert.equal(next.bytes, 42);
        return scope.assert.collect();
    }),
    test('rejects a conflicting policy during ordinary admission', async function (scope) {
        const store = ledgerStore(JSON.stringify(initial), null);
        await scope.assert.rejects(async function admit() {
            return await store.withStorageLedger(root, requested, inspectLedger);
        }, { message: 'Project store byte limits differ from the requested policy. Run overkill history prune.' });
        return scope.assert.collect();
    }),
    test('reports a compromised ledger lock before publishing', async function (scope) {
        const store = ledgerStore(null, new Error('Ledger lock lost'));
        await scope.assert.rejects(async function admit() {
            return await store.withStorageLedger(root, policy, inspectLedger);
        }, { message: 'Ledger lock lost' });
        return scope.assert.collect();
    }),
    test('publishes the new limits and clears maintenance ownership', async function (scope) {
        const store = ledgerStore(JSON.stringify(initial), null);
        await store.maintainStoragePolicy(maintenance('adopt-policy'), compact);
        const ledger = await store.withStorageLedger(root, requested, inspectLedger);
        scope.assert.deepEqual([ ledger.maxRunBytes, ledger.maxStoreBytes, ledger.maintenance ], [ 8, 32, null ]);
        return scope.assert.collect();
    }),
    test('adopts a disabled store ceiling regardless of retained bytes', async function (scope) {
        const store = ledgerStore(JSON.stringify({ ...initial, bytes: 48 }), null);
        const unlimited = { ...policy, maxStoreBytes: null };
        await store.maintainStoragePolicy({ ...maintenance('adopt-policy'), policy: unlimited }, compact);
        const ledger = await store.withStorageLedger(root, unlimited, inspectLedger);
        scope.assert.equal(ledger.maxStoreBytes, null);
        return scope.assert.collect();
    }),
    test('keeps the previous policy if the store remains over the requested limit', async function (scope) {
        const store = ledgerStore(JSON.stringify({ ...initial, bytes: 48 }), null);
        await scope.assert.rejects(async function maintain() {
            await store.maintainStoragePolicy(maintenance('adopt-policy'), compact);
        }, { message: 'The remaining evidence exceeds the requested project store limit.' });
        return scope.assert.collect();
    }),
    test('lets ordinary admission resume after a failed adoption', async function (scope) {
        const store = ledgerStore(JSON.stringify({ ...initial, bytes: 48 }), null);
        const [ adoption ] = await Promise.allSettled([
            store.maintainStoragePolicy(maintenance('adopt-policy'), compact)
        ]);
        const ledger = await store.withStorageLedger(root, policy, inspectLedger);
        scope.assert.deepEqual([ adoption.status, ledger.maintenance ], [ 'rejected', null ]);
        return scope.assert.collect();
    }),
    table({
        title: 'maintains evidence without adopting a new policy',
        cases: [ 'preserve-policy', 'rebuild-index' ] as const,
        caseTitle(intent) {
            return intent;
        },
        async test(scope) {
            const store = ledgerStore(JSON.stringify(initial), null);
            await store.maintainStoragePolicy({ ...maintenance(scope.parameters), policy }, compact);
            const ledger = await store.withStorageLedger(root, policy, inspectLedger);
            scope.assert.deepEqual(ledger, initial);
            return scope.assert.collect();
        }
    }),
    test('rejects an index rebuild under a conflicting policy', async function (scope) {
        const store = ledgerStore(JSON.stringify(initial), null);
        await scope.assert.rejects(async function maintain() {
            await store.maintainStoragePolicy(maintenance('rebuild-index'), compact);
        }, { message: 'Project store byte limits differ from the requested policy. Run overkill history prune.' });
        return scope.assert.collect();
    }),
    test('rejects ordinary admission during exclusive maintenance', async function (scope) {
        const store = ledgerStore(JSON.stringify({ ...initial, maintenance: writer }), null);
        await scope.assert.rejects(async function admit() {
            return await store.withStorageLedger(root, policy, inspectLedger);
        }, { message: 'Project store has an exclusive maintenance owner. Finish it or rerun overkill history prune.' });
        return scope.assert.collect();
    }),
    test('rejects takeover from a live maintenance owner', async function (scope) {
        const store = ledgerStore(JSON.stringify({ ...initial, maintenance: writer }), null);
        await scope.assert.rejects(async function maintain() {
            await store.maintainStoragePolicy(maintenance('adopt-policy'), compact);
        }, { message: 'Project store maintenance is active.' });
        return scope.assert.collect();
    }),
    test('rejects policy adoption while a run holds ownership', async function (scope) {
        const owned = retainStorageOwner(initial, 'active', writer, null);
        const store = ledgerStore(JSON.stringify(owned), null);
        await scope.assert.rejects(async function maintain() {
            await store.maintainStoragePolicy(maintenance('adopt-policy'), compact);
        }, { message: 'Project store accounting could not be reconciled or writers are active.' });
        return scope.assert.collect();
    }),
    table({
        title: 'reads pruned evidence paths for projection',
        cases: [
            { content: JSON.stringify({ pruned: { 'file:artifact': 'completed' } }), paths: [ 'artifact' ] },
            { content: '{"pruned":42}', paths: [] },
            { content: '{}', paths: [] },
            { content: null, paths: [] }
        ],
        async test(scope) {
            const { content, paths } = scope.parameters;
            const store = ledgerStore(content, null);
            scope.assert.deepEqual(Array.from(await store.readPrunedEvidencePaths(root)), paths);
            return scope.assert.collect();
        }
    })
]);
