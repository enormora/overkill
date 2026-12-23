import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import { createStorageLedger } from './storage-ledger.ts';
import { prepareStorageWrite } from './storage-publication.ts';
import { createStorageAdmission, type StorageAdmission, type StorageAdmissionRuntime } from './storage-admission.ts';

const limits = { maxRunBytes: 8, maxStoreBytes: 12, lockTimeoutMilliseconds: 5 };
const root = path.resolve('/runtime-state');
const file = path.join(root, 'runs', 'record.json');
const content = 'abc';
type PublicationOutcome =
    'append-fails' |
    'cleanup-fails' |
    'drops-data' |
    'invalid-directory' |
    'remove-fails' |
    'succeeds' |
    'write-fails';
type AdmissionFixture = {
    readonly storage: StorageAdmission;
    readonly seedEvidence: (target: string, value: string) => void;
    readonly evidence: ReadonlyMap<string, string>;
};

function admissionFixture(outcome: PublicationOutcome): AdmissionFixture {
    const evidence = new Map<string, string>();
    const directories = new Set<string>();
    const ledgers = new Map([ [ root, createStorageLedger(limits) ] ]);
    const withLedger: StorageAdmissionRuntime['withLedger'] = async function (directory, _policy, operation) {
        const updated = await operation(ledgers.get(directory) ?? createStorageLedger(limits));
        ledgers.set(directory, updated.ledger);
        return updated.value;
    };
    async function bytes(target: string): Promise<number | null> {
        const value = evidence.get(target);
        return value === undefined ? null : Buffer.byteLength(value);
    }
    const runtime: StorageAdmissionRuntime = {
        async read(target) {
            return evidence.get(target) ?? null;
        },
        async prepareDirectory(target) {
            directories.add(target);
        },
        async canonicalize(target) {
            return target;
        },
        async inspectPath(target) {
            const directory = directories.has(target) && outcome !== 'invalid-directory';
            return directories.has(target) || evidence.has(target)
                ? {
                    isDirectory() {
                        return directory;
                    }
                }
                : null;
        },
        async inspectEvidence(target) {
            const size = await bytes(target);
            return size === null ? { bytes: null, identity: null } : { bytes: size, identity: target };
        },
        async observePublication(directory, claim) {
            return {
                actual: await bytes(path.join(directory, claim.file)),
                temporary: claim.temporary === null ? null : await bytes(path.join(directory, claim.temporary))
            };
        },
        async publish(target, temporary, value) {
            if (outcome === 'write-fails' || outcome === 'cleanup-fails') {
                evidence.set(temporary, String(value));
                throw new Error('Write failed.');
            }
            if (outcome !== 'drops-data') {
                evidence.set(target, String(value));
            }
        },
        async append(target, value) {
            if (outcome === 'append-fails') {
                throw new Error('Append failed.');
            }
            evidence.set(target, (evidence.get(target) ?? '') + Buffer.from(value).toString('utf8'));
        },
        async remove(target) {
            if (outcome === 'cleanup-fails' || outcome === 'remove-fails') {
                throw new Error('Cleanup failed.');
            }
            evidence.delete(target);
        },
        withLedger,
        finishLedger: withLedger
    };
    return {
        storage: createStorageAdmission(root, limits, 'run', runtime),
        evidence,
        seedEvidence(target, value) {
            evidence.set(target, value);
        }
    };
}

const publicationContents = {
    text: 'small text',
    multibyte: 'æ'.repeat(32_769),
    binary: Buffer.from('mutable bytes')
};

export const testNode = suite('storage admission writes', [
    table({
        title: 'records a digest for bounded immutable text',
        cases: [
            { content: 'text', expected: true },
            { content: 'multibyte', expected: false },
            { content: 'binary', expected: false }
        ] as const,
        test(scope) {
            const { content: kind, expected } = scope.parameters;
            const pending = prepareStorageWrite('runs/evidence.json', 'run', {
                target: file,
                content: publicationContents[kind],
                mutation: 'replace',
                shared: false,
                required: true
            });
            scope.assert.equal(pending.contentDigest !== null, expected);
            return scope.assert.collect();
        }
    }),
    test('releases remaining inline captures and completion bytes when the run ends', async function (scope) {
        const { storage } = admissionFixture('succeeds');
        await storage.adjustCaptureSpace(5);
        await storage.beginRun('run', 3, 'policy');
        await storage.releaseRunSpace('run');
        await storage.write(file, '12345678');
        scope.assert.equal(await storage.read(file), '12345678');
        return scope.assert.collect();
    }),
    test('an exempt run keeps captures and evidence beyond the per-run limit', async function (scope) {
        const { storage } = admissionFixture('succeeds');
        await storage.beginRun('run', 0, 'exempt');
        await storage.adjustCaptureSpace(6);
        await storage.write(file, content);
        scope.assert.equal(await storage.read(file), content);
        return scope.assert.collect();
    }),
    test('inline capture competes with stored data for the per-run limit', async function (scope) {
        const { storage } = admissionFixture('succeeds');
        await storage.adjustCaptureSpace(6);
        await scope.assert.rejects(async function writeOverBudget() {
            await storage.write(file, content);
        }, { message: 'Storage budget exceeded for run: cannot reserve 3 bytes.' });
        return scope.assert.collect();
    }),
    test('releases completion space when the run produced no inline captures', async function (scope) {
        const { storage } = admissionFixture('succeeds');
        await storage.beginRun('run', 8, 'policy');
        await storage.releaseRunSpace('run');
        await storage.write(file, '12345678');
        scope.assert.equal(await storage.read(file), '12345678');
        return scope.assert.collect();
    }),
    test('a failed removal leaves the evidence available for replacement', async function (scope) {
        const { storage } = admissionFixture('remove-fails');
        await storage.write(file, content);
        const [ removed ] = await Promise.allSettled([ storage.remove(file) ]);
        const unchanged = await storage.read(file);
        await storage.write(file, 'new');
        scope.assert.deepEqual([ removed.status, unchanged, await storage.read(file) ], [ 'rejected', content, 'new' ]);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects paths outside managed evidence',
        cases: [
            { destination: root },
            { destination: path.resolve(root, '..', 'outside.json') },
            { destination: path.join(root, 'storage-admission', 'ledger.json') }
        ],
        async test(scope) {
            const { storage } = admissionFixture('succeeds');
            const { destination } = scope.parameters;
            await scope.assert.rejects(async function publish() {
                await storage.write(destination, content);
            }, { message: `Invalid project evidence path: ${destination}` });
            return scope.assert.collect();
        }
    }),
    test('rejects a file that blocks an evidence directory', async function (scope) {
        const { storage, seedEvidence } = admissionFixture('succeeds');
        const blocked = path.dirname(file);
        seedEvidence(blocked, content);
        await scope.assert.rejects(async function publish() {
            await storage.write(file, content);
        }, { message: `Invalid project evidence directory: ${blocked}` });
        return scope.assert.collect();
    }),
    test('does not publish unaccounted evidence', async function (scope) {
        const { storage, seedEvidence } = admissionFixture('succeeds');
        seedEvidence(file, content);
        await scope.assert.rejects(async function overwrite() {
            await storage.write(file, 'overwrite');
        }, { message: 'Project store accounting differs from stored evidence: runs/record.json' });
        return scope.assert.collect();
    }),
    test('rejects publication when the writer did not produce the reserved file', async function (scope) {
        const { storage } = admissionFixture('drops-data');
        await scope.assert.rejects(async function publish() {
            await storage.write(file, content);
        }, { message: 'Project store accounting differs after publishing evidence: runs/record.json' });
        return scope.assert.collect();
    }),
    test('removes temporary evidence when publication fails', async function (scope) {
        const { storage, evidence } = admissionFixture('write-fails');
        let message = 'Write resolved.';
        try {
            await storage.write(file, content);
        } catch (error: unknown) {
            message = error instanceof Error ? error.message : String(error);
        }
        scope.assert.deepEqual([ message, Array.from(evidence.keys()) ], [ 'Write failed.', [] ]);
        return scope.assert.collect();
    }),
    test('preserves both publication and cleanup failures', async function (scope) {
        const { storage } = admissionFixture('cleanup-fails');
        await scope.assert.rejects(async function publish() {
            await storage.write(file, content);
        }, { message: 'Evidence write and cleanup failed.' });
        return scope.assert.collect();
    }),
    test('publishes a bounded append using the original file', async function (scope) {
        const { storage } = admissionFixture('succeeds');
        await storage.create(file, content);
        await storage.append(file, Buffer.from('de'));
        scope.assert.equal(await storage.read(file), 'abcde');
        return scope.assert.collect();
    }),
    test('allows required metadata to use held completion space', async function (scope) {
        const { storage } = admissionFixture('succeeds');
        await storage.beginRun('run', limits.maxRunBytes, 'policy');
        await storage.writeRequired(file, content);
        scope.assert.equal(await storage.read(file), content);
        return scope.assert.collect();
    }),
    test('releases appended bytes when discarding a provisional file', async function (scope) {
        const { storage } = admissionFixture('succeeds');
        await storage.create(file, content);
        await storage.append(file, Buffer.from('de'));
        await storage.remove(file);
        await storage.write(file, '12345678');
        scope.assert.equal(await storage.read(file), '12345678');
        return scope.assert.collect();
    }),
    test('rejects a ledger directory that cannot hold accounting files', async function (scope) {
        const { storage } = admissionFixture('invalid-directory');
        await scope.assert.rejects(async function publish() {
            await storage.write(file, content);
        }, { message: 'Invalid project store accounting directory.' });
        return scope.assert.collect();
    }),
    test('charges shared publication against the store after settling', async function (scope) {
        const { storage } = admissionFixture('succeeds');
        await storage.writeShared(file, '12345678');
        const next = path.join(root, 'runs', 'another.json');
        await storage.write(next, '1234');
        scope.assert.equal(await storage.read(next), '1234');
        return scope.assert.collect();
    }),
    test('keeps an uncertain append reserved until reconciliation', async function (scope) {
        const { storage } = admissionFixture('append-fails');
        await storage.create(file, content);
        try {
            await storage.append(file, Buffer.from('de'));
        } catch (error: unknown) {
            if (!(error instanceof Error) || error.message !== 'Append failed.') {
                throw error;
            }
        }
        await scope.assert.rejects(async function overwritePendingFile() {
            await storage.write(file, content);
        }, { message: 'Storage write already pending for runs/record.json.' });
        return scope.assert.collect();
    })
]);
