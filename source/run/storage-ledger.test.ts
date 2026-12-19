import { suite, table, test } from '@overkill-dev/test';
import {
    assignCompletionSpace,
    claimStorageWrite,
    createStorageLedger,
    settleStorageWrite,
    type WriteClaim
} from './storage-ledger.ts';

const limits = { maxRunBytes: 8, maxStoreBytes: 12 };
const file = 'runs/record.json';
const run = 'first';
const claim: WriteClaim = { file, run, temporary: 'runs/record.tmp', bytes: 6, mutation: 'replace', required: false };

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
    })
]);
