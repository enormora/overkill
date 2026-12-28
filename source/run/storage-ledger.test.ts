import { suite, table, test } from '@overkill-dev/test';
import {
    assignCompletionSpace,
    claimStorageWrite,
    createStorageLedger,
    historyIndexFile,
    openStorageLedger,
    reconcileHistoryIndex,
    releaseRunSpace,
    settleStorageWrite,
    type WriteClaim
} from './storage-ledger.ts';
import { assignRunBudget, retainStorageOwner } from './storage-run-owner.ts';

const limits = { maxRunBytes: 8, maxStoreBytes: 12 };
const file = 'runs/record.json';
const run = 'first';
const claim: WriteClaim = { file, run, temporary: 'runs/record.tmp', bytes: 6, mutation: 'replace', required: false };

const writer = { host: 'host', pid: 1 };

function exemptLedger(): ReturnType<typeof createStorageLedger> {
    return assignRunBudget(retainStorageOwner(createStorageLedger(limits), run, writer, null), run, 'exempt');
}

function publish(initial: ReturnType<typeof createStorageLedger>): ReturnType<typeof createStorageLedger> {
    const admitted = claimStorageWrite(initial, claim, null).ledger;
    return settleStorageWrite(
        admitted,
        { claim, outcome: 'published', retainedBy: claim.run },
        { actual: claim.bytes, temporary: null }
    )
        .ledger;
}

export const testNode = suite('storage ledger', [
    table({
        title: 'rejects a claim that exceeds its account',
        cases: [
            { caseDescription: 'per-run', requested: { ...claim, bytes: 9 }, limit: 'run' },
            { caseDescription: 'shared', requested: { ...claim, run: null, bytes: 13 }, limit: 'store' }
        ],
        test(scope) {
            const { requested, limit } = scope.parameters;
            const { assert } = scope;
            assert.throws(function reserveOversizedClaim() {
                claimStorageWrite(createStorageLedger(limits), requested, null);
            }, { message: `Storage budget exceeded for ${limit}: cannot reserve ${requested.bytes} bytes.` });
            return assert.collect();
        }
    }),
    table({
        title: 'admits any claim under a disabled ceiling',
        cases: [
            { caseDescription: 'per-run', policy: { ...limits, maxRunBytes: null }, bytes: limits.maxStoreBytes },
            { caseDescription: 'shared', policy: { maxRunBytes: null, maxStoreBytes: null }, bytes: 1024 }
        ],
        test(scope) {
            const { policy, bytes } = scope.parameters;
            const admitted = claimStorageWrite(createStorageLedger(policy), { ...claim, bytes }, null);
            scope.assert.equal(admitted.ledger.bytes, bytes);
            return scope.assert.collect();
        }
    }),
    test('keeps the shared ceiling when only the per-run ceiling is disabled', function (scope) {
        const ledger = createStorageLedger({ ...limits, maxRunBytes: null });
        scope.assert.throws(function exceedStore() {
            claimStorageWrite(ledger, { ...claim, bytes: 13 }, null);
        }, { message: 'Storage budget exceeded for store: cannot reserve 13 bytes.' });
        return scope.assert.collect();
    }),
    test('an exempt run passes the per-run ceiling', function (scope) {
        const admitted = claimStorageWrite(exemptLedger(), { ...claim, bytes: 10 }, null);
        scope.assert.equal(admitted.ledger.runs[`run:${run}`], 10);
        return scope.assert.collect();
    }),
    test('an exempt run still respects the shared ceiling', function (scope) {
        scope.assert.throws(function exceedStore() {
            claimStorageWrite(exemptLedger(), { ...claim, bytes: 13 }, null);
        }, { message: 'Storage budget exceeded for store: cannot reserve 13 bytes.' });
        return scope.assert.collect();
    }),
    test('an exemption covers only its own run', function (scope) {
        scope.assert.throws(function exceedPeerCeiling() {
            claimStorageWrite(exemptLedger(), { ...claim, run: 'other', bytes: 9 }, null);
        }, { message: 'Storage budget exceeded for run: cannot reserve 9 bytes.' });
        return scope.assert.collect();
    }),
    test('an exemption survives new pins on its run', function (scope) {
        const pinned = retainStorageOwner(exemptLedger(), run, writer, 'replayed');
        scope.assert.deepEqual(pinned.owners, {
            [`run:${run}`]: { ...writer, pins: [ 'replayed' ], runBudget: 'exempt' }
        });
        return scope.assert.collect();
    }),
    test('an exemption ends when its run releases storage', function (scope) {
        const released = releaseRunSpace(exemptLedger(), run).ledger;
        scope.assert.throws(function exceedAfterRelease() {
            claimStorageWrite(released, { ...claim, bytes: 9 }, null);
        }, { message: 'Storage budget exceeded for run: cannot reserve 9 bytes.' });
        return scope.assert.collect();
    }),
    test('owners from an older ledger follow the configured ceiling', function (scope) {
        const stored = { ...createStorageLedger(limits), owners: { [`run:${run}`]: { ...writer, pins: [] } } };
        const ledger = openStorageLedger(limits, { kind: 'stored', content: JSON.stringify(stored) });
        scope.assert.throws(function exceedConfiguredCeiling() {
            claimStorageWrite(ledger, { ...claim, bytes: 9 }, null);
        }, { message: 'Storage budget exceeded for run: cannot reserve 9 bytes.' });
        return scope.assert.collect();
    }),
    test('a run under the policy keeps the owner entry that older versions read', function (scope) {
        const ledger = assignRunBudget(exemptLedger(), run, 'policy');
        scope.assert.equal(
            JSON.stringify(ledger.owners),
            JSON.stringify({ [`run:${run}`]: { ...writer, pins: [] } })
        );
        return scope.assert.collect();
    }),
    test('reopens a stored ledger with disabled ceilings', function (scope) {
        const policy = { maxRunBytes: null, maxStoreBytes: null };
        const content = JSON.stringify(createStorageLedger(policy));
        const ledger = openStorageLedger(policy, { kind: 'stored', content });
        scope.assert.deepEqual([ ledger.maxRunBytes, ledger.maxStoreBytes ], [ null, null ]);
        return scope.assert.collect();
    }),
    test('treats a disabled ceiling as a conflicting policy for a finite store', function (scope) {
        const content = JSON.stringify(createStorageLedger(limits));
        scope.assert.throws(function openWithoutCeiling() {
            openStorageLedger({ ...limits, maxStoreBytes: null }, { kind: 'stored', content });
        }, { message: 'Project store byte limits differ from the requested policy. Run overkill history prune.' });
        return scope.assert.collect();
    }),
    test('charges pending writes to other owners', function (scope) {
        const admitted = claimStorageWrite(createStorageLedger(limits), claim, null).ledger;
        const competitor = { ...claim, file: 'runs/other.json', run: 'other', bytes: 7 };
        scope.assert.throws(function holdSpace() {
            claimStorageWrite(admitted, competitor, null);
        }, { message: 'Storage budget exceeded for store: cannot reserve 7 bytes.' });
        return scope.assert.collect();
    }),
    test('refuses another claim for a pending destination', function (scope) {
        const admitted = claimStorageWrite(createStorageLedger(limits), claim, null).ledger;
        scope.assert.throws(function holdSpace() {
            claimStorageWrite(admitted, claim, null);
        }, { message: `Storage write already pending for ${file}.` });
        return scope.assert.collect();
    }),
    test('seals writes against inconsistent evidence bytes', function (scope) {
        const result = claimStorageWrite(createStorageLedger(limits), claim, 1);
        scope.assert.equal(result.value, false);
        return scope.assert.collect();
    }),
    test('a create claim preserves existing evidence', function (scope) {
        const published = publish(createStorageLedger(limits));
        scope.assert.throws(function recreate() {
            claimStorageWrite(published, { ...claim, mutation: 'create' }, claim.bytes);
        }, { message: `Evidence file already exists: ${file}.` });
        return scope.assert.collect();
    }),
    test('an append claim requires the original run', function (scope) {
        const published = publish(createStorageLedger(limits));
        scope.assert.throws(function append() {
            claimStorageWrite(published, { ...claim, mutation: 'append', run: 'other' }, claim.bytes);
        }, { message: `Capture is unavailable to this writer: ${file}` });
        return scope.assert.collect();
    }),
    test('does not settle while an atomic temporary copy remains', function (scope) {
        const admitted = claimStorageWrite(createStorageLedger(limits), claim, null).ledger;
        const result = settleStorageWrite(
            admitted,
            { claim, outcome: 'published', retainedBy: run },
            { actual: claim.bytes, temporary: claim.bytes }
        );
        scope.assert.equal(result.value, false);
        return scope.assert.collect();
    }),
    test('releases the charge for a discarded captured file', function (scope) {
        const published = publish(createStorageLedger(limits));
        const discard = { ...claim, mutation: 'remove' as const, temporary: null, bytes: 0 };
        const admitted = claimStorageWrite(published, discard, claim.bytes).ledger;
        const removed = settleStorageWrite(
            admitted,
            { claim: discard, outcome: 'removed', retainedBy: run },
            { actual: null, temporary: null }
        )
            .ledger;
        scope.assert.equal(claimStorageWrite(removed, { ...claim, bytes: limits.maxRunBytes }, null).value, true);
        return scope.assert.collect();
    }),
    test('restores completion space when required publication fails', function (scope) {
        const reserved = assignCompletionSpace(createStorageLedger(limits), run, limits.maxRunBytes).ledger;
        const required = { ...claim, required: true };
        const admitted = claimStorageWrite(reserved, required, null).ledger;
        const cancelled = settleStorageWrite(
            admitted,
            { claim: required, outcome: 'unchanged', retainedBy: run },
            { actual: null, temporary: null }
        )
            .ledger;
        scope.assert.throws(function retainOptionalEvidence() {
            claimStorageWrite(cancelled, { ...claim, bytes: 1 }, null);
        }, { message: 'Storage budget exceeded for run: cannot reserve 1 bytes.' });
        return scope.assert.collect();
    }),
    test('charges appended evidence to its original run', function (scope) {
        const published = publish(createStorageLedger(limits));
        const append: WriteClaim = { ...claim, mutation: 'append', bytes: 2, temporary: null };
        const admitted = claimStorageWrite(published, append, claim.bytes).ledger;
        const appended = settleStorageWrite(
            admitted,
            { claim: append, outcome: 'appended', retainedBy: run },
            { actual: claim.bytes + append.bytes, temporary: null }
        )
            .ledger;
        scope.assert.throws(function captureMore() {
            claimStorageWrite(appended, { ...append, bytes: 1 }, limits.maxRunBytes);
        }, { message: 'Storage budget exceeded for run: cannot reserve 1 bytes.' });
        return scope.assert.collect();
    }),
    test('transfers shared history bytes to the store when publication completes', function (scope) {
        const admitted = claimStorageWrite(createStorageLedger(limits), claim, null).ledger;
        const shared = settleStorageWrite(
            admitted,
            { claim, outcome: 'published', retainedBy: null },
            { actual: claim.bytes, temporary: null }
        )
            .ledger;
        const nextRunWrite = { ...claim, file: 'runs/other.json', bytes: 6 };
        scope.assert.equal(claimStorageWrite(shared, nextRunWrite, null).value, true);
        return scope.assert.collect();
    }),
    test('releases the previous atomic copy after replacing it', function (scope) {
        const starting = { ...limits, maxRunBytes: limits.maxStoreBytes };
        const published = publish(createStorageLedger(starting));
        const replacement = { ...claim, bytes: 4 };
        const admitted = claimStorageWrite(published, replacement, claim.bytes).ledger;
        const replaced = settleStorageWrite(
            admitted,
            { claim: replacement, outcome: 'published', retainedBy: run },
            { actual: replacement.bytes, temporary: null }
        )
            .ledger;
        const next = { ...claim, file: 'runs/second.json', bytes: 8 };
        scope.assert.equal(claimStorageWrite(replaced, next, null).value, true);
        return scope.assert.collect();
    }),
    table({
        title: 'corrects the accounted history index to its stored size',
        cases: [
            { caseDescription: 'missing', tracked: 4, actual: null, bytes: 6 },
            { caseDescription: 'smaller', tracked: 4, actual: 1, bytes: 7 },
            { caseDescription: 'larger', tracked: 4, actual: 6, bytes: 12 },
            { caseDescription: 'untracked', tracked: null, actual: 3, bytes: 9 }
        ],
        test(scope) {
            const { tracked, actual, bytes } = scope.parameters;
            const { files, ...published } = publish(createStorageLedger(limits));
            const index = `file:${historyIndexFile}`;
            const initial = {
                ...published,
                bytes: published.bytes + (tracked ?? 0),
                files: tracked === null ? files : { ...files, [index]: { bytes: tracked, run: null } }
            };
            scope.assert.deepEqual(reconcileHistoryIndex(initial, actual), {
                ...published,
                bytes,
                files: actual === null ? files : { ...files, [index]: { bytes: actual, run: null } }
            });
            return scope.assert.collect();
        }
    }),
    test('corrects the run that owns the history index', function (scope) {
        const index = { ...claim, file: historyIndexFile };
        const { ledger } = settleStorageWrite(
            claimStorageWrite(createStorageLedger(limits), index, null).ledger,
            { claim: index, outcome: 'published', retainedBy: run },
            { actual: index.bytes, temporary: null }
        );
        scope.assert.deepEqual(reconcileHistoryIndex(ledger, 2).runs, { [`run:${run}`]: 2 });
        return scope.assert.collect();
    }),
    test('clears unused completion space when the owner completes', function (scope) {
        const reserved = assignCompletionSpace(createStorageLedger(limits), run, limits.maxRunBytes).ledger;
        const completed = assignCompletionSpace(reserved, run, 0).ledger;
        scope.assert.equal(claimStorageWrite(completed, claim, null).value, true);
        return scope.assert.collect();
    }),
    test('opens an empty project store with existing coordination metadata', function (scope) {
        const ledger = openStorageLedger(limits, { kind: 'new', entries: [ 'project-id', 'storage-admission' ] });
        scope.assert.equal(claimStorageWrite(ledger, claim, null).value, true);
        return scope.assert.collect();
    }),
    test('requires accounting for an existing evidence directory', function (scope) {
        scope.assert.throws(function openExistingEvidence() {
            openStorageLedger(limits, { kind: 'new', entries: [ 'runs' ] });
        }, { message: 'Project store has evidence without storage accounting. Select a fresh runtimeStateDir.' });
        return scope.assert.collect();
    }),
    test('retains the first writer’s configured limits', function (scope) {
        const content = JSON.stringify(createStorageLedger(limits));
        scope.assert.throws(function openWithDifferentLimits() {
            openStorageLedger({ ...limits, maxStoreBytes: 16 }, { kind: 'stored', content });
        }, { message: 'Project store byte limits differ from the requested policy. Run overkill history prune.' });
        return scope.assert.collect();
    }),
    test('rejects a conflicting retention window without maintenance', function (scope) {
        const content = JSON.stringify(createStorageLedger({ ...limits, detailedRunLimit: 1 }));
        scope.assert.throws(function openWithDifferentRetention() {
            openStorageLedger({ ...limits, detailedRunLimit: 2 }, { kind: 'stored', content });
        }, {
            message: 'Project store retention policy differs from the requested policy. Run overkill history prune.'
        });
        return scope.assert.collect();
    }),
    test('refuses persistence after the ledger has been sealed', function (scope) {
        const initial = createStorageLedger(limits);
        const { ledger } = claimStorageWrite(initial, claim, 1);
        const content = JSON.stringify(ledger);
        scope.assert.throws(function reopenSealedLedger() {
            openStorageLedger(limits, { kind: 'stored', content });
        }, { message: 'Project store accounting is sealed because stored evidence differs from the ledger.' });
        return scope.assert.collect();
    }),
    test('restores active reservations when opening the ledger', function (scope) {
        const { ledger } = claimStorageWrite(createStorageLedger(limits), claim, null);
        const restored = openStorageLedger(limits, { kind: 'stored', content: JSON.stringify(ledger) });
        scope.assert.throws(function claimAdmittedPath() {
            claimStorageWrite(restored, claim, null);
        }, { message: `Storage write already pending for ${file}.` });
        return scope.assert.collect();
    })
]);
