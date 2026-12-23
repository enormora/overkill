import { hash } from 'node:crypto';
import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import { hasAbandonedStorage } from './storage-identity.ts';
import {
    assignCompletionSpace,
    claimStorageWrite,
    createStorageLedger,
    journalStorageClaim,
    recordStagedFile,
    settleStorageWrite,
    type StorageLedger,
    type StorageMutation,
    type WriteClaim
} from './storage-ledger.ts';
import { retainStorageOwner } from './storage-run-owner.ts';
import {
    assertStorageInventory,
    reconcileLegacyReservations,
    reconcileStorageClaims,
    type StorageRecoveryRuntime
} from './storage-recovery.ts';

const directory = path.resolve('/evidence');
const file = path.join('runs', 'artifact');
const temporary = `${file}.staging.tmp`;
const run = 'abandoned';
const writer = { host: 'runner', pid: 42 };
const policy = { maxRunBytes: 64, maxStoreBytes: 64 };
const original = { id: 'original', bytes: 4 };
const staged = { id: 'staged', bytes: 6 };

type EvidenceFile = { readonly id: string; readonly bytes: number; };
type Files = Readonly<Record<string, EvidenceFile | null>>;
type RecoveryInput = {
    readonly files: Files;
    readonly alive: boolean;
    readonly blocked: string | null;
};

type RecoveryFixture = {
    readonly runtime: StorageRecoveryRuntime;
    readonly removed: readonly string[];
};

function recoverFrom(input: RecoveryInput): RecoveryFixture {
    const data = new Map(Object.entries(input.files));
    const removed: string[] = [];
    function fileAt(target: string): EvidenceFile | null {
        return data.get(path.relative(directory, target)) ?? null;
    }
    const runtime: StorageRecoveryRuntime = {
        async status(target) {
            const relative = path.relative(directory, target);
            return relative === input.blocked
                ? {
                    isDirectory() {
                        return false;
                    }
                }
                : null;
        },
        async identity(target) {
            return fileAt(target)?.id ?? null;
        },
        async bytes(target) {
            return fileAt(target)?.bytes ?? null;
        },
        async observe(root, claim) {
            const actual = fileAt(path.join(root, claim.file))?.bytes ?? null;
            const held = claim.temporary === null ? null : fileAt(path.join(root, claim.temporary))?.bytes ?? null;
            return { actual, temporary: held };
        },
        async names(target) {
            const relative = path.relative(directory, target);
            const prefix = relative === '' ? '' : relative + path.sep;
            const children = Array
                .from(data.keys())
                .filter(function belowDirectory(key) {
                    return key.startsWith(prefix);
                })
                .map(function relativeEntry(key) {
                    const remaining = key.slice(prefix.length);
                    return remaining.split(path.sep)[0] ?? '';
                });
            return Array.from(new Set(children), function describeEntry(name) {
                const child = path.join(target, name);
                return {
                    name,
                    isDirectory() {
                        return fileAt(child) === null;
                    }
                };
            });
        },
        async read(target) {
            return fileAt(target)?.id ?? 'null';
        },
        async digest() {
            throw new Error('No digest is available for this fixture.');
        },
        async remove(target) {
            const key = path.relative(directory, target);
            data.delete(key);
            removed.push(key);
        },
        exited() {
            return !input.alive;
        }
    };
    return { runtime, removed };
}

function writeClaim(mutation: StorageMutation, location: string, count: number): WriteClaim {
    const staging = mutation === 'replace' || mutation === 'create' ? temporary : null;
    return { file: location, mutation, bytes: count, temporary: staging, run, required: false };
}

function storedFile(): StorageLedger {
    const claim = writeClaim('replace', file, original.bytes);
    const reserved = claimStorageWrite(createStorageLedger(policy), claim, null).ledger;
    return settleStorageWrite(
        reserved,
        { claim, outcome: 'published', retainedBy: run },
        { actual: original.bytes, temporary: null }
    )
        .ledger;
}

function recordStagedIdentity(ledger: StorageLedger, location: string, identity: string | null): StorageLedger {
    return identity === null ? ledger : recordStagedFile(ledger, location, identity).ledger;
}

function outstanding(
    claim: WriteClaim,
    prior: EvidenceFile | null,
    identity: string | null,
    contentDigest: string | null
): StorageLedger {
    const ledger = prior === null ? createStorageLedger(policy) : storedFile();
    const reserved = claimStorageWrite(ledger, claim, prior?.bytes ?? null).ledger;
    const ownership = {
        writer,
        retainedBy: run,
        previous: prior?.id ?? null,
        prunedFor: null,
        contentDigest
    };
    const journal = journalStorageClaim(reserved, claim, ownership);
    return recordStagedIdentity(journal, claim.file, identity);
}

type PublicationCase = {
    readonly caseDescription: string;
    readonly mutation: StorageMutation;
    readonly present: EvidenceFile | null;
    readonly temporary: EvidenceFile | null;
    readonly stagedId: string | null;
    readonly bytes: number;
    readonly released: boolean;
    readonly removed: readonly string[];
};

const publications: readonly PublicationCase[] = [
    {
        caseDescription: 'published replacement',
        mutation: 'replace',
        present: staged,
        temporary: null,
        stagedId: staged.id,
        bytes: 6,
        released: true,
        removed: [ temporary ]
    },
    {
        caseDescription: 'unchanged destination and leftover temporary',
        mutation: 'replace',
        present: original,
        temporary: staged,
        stagedId: staged.id,
        bytes: 4,
        released: true,
        removed: [ temporary ]
    },
    {
        caseDescription: 'oversized temporary',
        mutation: 'replace',
        present: original,
        temporary: { id: 'unexpected', bytes: 8 },
        stagedId: staged.id,
        bytes: 10,
        released: false,
        removed: []
    },
    {
        caseDescription: 'foreign destination',
        mutation: 'replace',
        present: { id: 'foreign', bytes: 4 },
        temporary: staged,
        stagedId: staged.id,
        bytes: 10,
        released: false,
        removed: []
    },
    {
        caseDescription: 'interrupted append with retained prefix',
        mutation: 'append',
        present: { ...original, bytes: 7 },
        temporary: null,
        stagedId: null,
        bytes: 7,
        released: true,
        removed: []
    },
    {
        caseDescription: 'interrupted removal',
        mutation: 'remove',
        present: null,
        temporary: null,
        stagedId: null,
        bytes: 0,
        released: true,
        removed: []
    }
];

export const testNode = suite('storage recovery', [
    table({
        title: 'reconciles interrupted effects against retained bytes',
        cases: publications,
        async test(scope) {
            const outcome = scope.parameters;
            const claim = writeClaim(outcome.mutation, file, outcome.mutation === 'remove' ? 0 : staged.bytes);
            const ledger = outstanding(claim, original, outcome.stagedId, null);
            const { runtime, removed } = recoverFrom({
                files: { [file]: outcome.present, [temporary]: outcome.temporary },
                alive: false,
                blocked: null
            });
            const actual = await reconcileStorageClaims({ root: directory, runtime }, ledger);
            scope.assert.deepEqual(
                [ actual.bytes, actual.sealed, removed ],
                [ outcome.bytes, !outcome.released, outcome.removed ]
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'reconciles an interrupted text replacement by its recorded digest',
        cases: [
            { published: 'stored', temporary: null, expected: { sealed: false, bytes: 6 } },
            { published: 'forged', temporary: null, expected: { sealed: true, bytes: 10 } },
            { published: 'stored', temporary: staged, expected: { sealed: true, bytes: 10 } }
        ],
        async test(scope) {
            const { published, expected } = scope.parameters;
            const claim = writeClaim('replace', file, staged.bytes);
            const ledger = outstanding(claim, original, null, hash('sha256', 'stored'));
            const { runtime } = recoverFrom({
                files: { [file]: staged, [temporary]: scope.parameters.temporary },
                alive: false,
                blocked: null
            });
            const evidence = {
                ...runtime,
                async digest() {
                    return hash('sha256', published);
                }
            };
            const { sealed, bytes } = await reconcileStorageClaims({ root: directory, runtime: evidence }, ledger);
            scope.assert.deepEqual({ sealed, bytes }, expected);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'starts recovery only for tracked claims or owners that exited',
        cases: [
            { tracked: 'claim', exited: true, expected: true },
            { tracked: 'owner', exited: true, expected: true },
            { tracked: 'claim', exited: false, expected: false },
            { tracked: 'owner', exited: false, expected: false }
        ] as const,
        test(scope) {
            const { tracked, exited, expected } = scope.parameters;
            const claim = writeClaim('replace', file, staged.bytes);
            const ledger = tracked === 'owner'
                ? retainStorageOwner(createStorageLedger(policy), run, writer, null)
                : outstanding(claim, null, staged.id, null);
            const abandoned = hasAbandonedStorage(ledger, function writerExited() {
                return exited;
            });
            scope.assert.equal(abandoned, expected);
            return scope.assert.collect();
        }
    }),
    test('keeps the active writer reservation intact', async function (scope) {
        const ledger = outstanding(writeClaim('replace', file, staged.bytes), null, staged.id, null);
        const { runtime } = recoverFrom({ files: {}, alive: true, blocked: null });
        const actual = await reconcileStorageClaims({ root: directory, runtime }, ledger);
        scope.assert.equal(actual, ledger);
        return scope.assert.collect();
    }),
    test('releases completion space when the owner exited without publishing', async function (scope) {
        const owned = retainStorageOwner(createStorageLedger(policy), run, writer, null);
        const { ledger } = assignCompletionSpace(owned, run, 12);
        const { runtime } = recoverFrom({ files: {}, alive: false, blocked: null });
        const actual = await reconcileStorageClaims({ root: directory, runtime }, ledger);
        scope.assert.equal(actual.bytes, 0);
        return scope.assert.collect();
    }),
    test('rejects journals that point outside the store', async function (scope) {
        const claim = writeClaim('replace', path.join('..', 'external'), staged.bytes);
        const ledger = outstanding(claim, null, staged.id, null);
        const { runtime } = recoverFrom({ files: {}, alive: false, blocked: null });
        await scope.assert.rejects(async function recover() {
            return await reconcileStorageClaims({ root: directory, runtime }, ledger);
        }, { message: 'Invalid storage journal path.' });
        return scope.assert.collect();
    }),
    test('rejects a journal with a linked parent', async function (scope) {
        const ledger = outstanding(writeClaim('replace', file, staged.bytes), null, staged.id, null);
        const { runtime } = recoverFrom({ files: {}, alive: false, blocked: 'runs' });
        await scope.assert.rejects(async function recover() {
            return await reconcileStorageClaims({ root: directory, runtime }, ledger);
        }, { message: 'Invalid storage journal directory.' });
        return scope.assert.collect();
    }),
    test('checks accounted files without treating ledger metadata as evidence', async function (scope) {
        const { runtime } = recoverFrom({
            files: { [file]: original, [path.join('storage-admission', 'ledger.json')]: staged },
            alive: false,
            blocked: null
        });
        const accepted = await Promise.allSettled([
            assertStorageInventory({ root: directory, runtime }, storedFile())
        ]);
        scope.assert.deepEqual(accepted, [ { status: 'fulfilled', value: undefined } ]);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects inconsistent inventory',
        cases: [
            { files: {}, message: 'Tracked project evidence is missing from the store.' },
            { files: { [file]: staged }, message: `Project store accounting differs from stored evidence: ${file}` },
            {
                files: { untracked: staged },
                message: 'Project store accounting differs from stored evidence: untracked'
            }
        ],
        async test(scope) {
            const { files, message } = scope.parameters;
            const { runtime } = recoverFrom({ files, alive: false, blocked: null });
            await scope.assert.rejects(async function inspect() {
                await assertStorageInventory({ root: directory, runtime }, storedFile());
            }, { message });
            return scope.assert.collect();
        }
    }),
    test('releases verifiable ownership from the preceding ledger format', async function (scope) {
        const initial = { ...createStorageLedger(policy), retention: null };
        const { ledger } = assignCompletionSpace(initial, run, 12);
        const activeOwner = path.join('active-runs', `${run}.json`);
        const { runtime } = recoverFrom({
            files: { [activeOwner]: { id: JSON.stringify(writer), bytes: 12 } },
            alive: false,
            blocked: null
        });
        const actual = await reconcileLegacyReservations({ root: directory, runtime }, ledger);
        scope.assert.equal(actual.bytes, 0);
        return scope.assert.collect();
    })
]);
