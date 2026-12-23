import { execFile } from 'node:child_process';
import { mkdtempDisposable, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { suite, test } from '@overkill-dev/test';
import { createAttachmentStore, type AttachmentStore } from '../../../run/attachment-store.ts';
import { defaultAttachmentRetention } from '../../../test-support/default-attachment-retention.ts';
import { defaultHistoryPolicy } from '../../../config/history-policy.ts';
import { createNodeStorageAdmission } from '../../../run/storage-admission.ts';
import { maintainStoredEvidence } from '../../../run/storage-maintenance.ts';

async function executeFile(executable: string, args: readonly string[]): Promise<string> {
    return new Promise(function run(resolve, reject) {
        execFile(executable, args, function finish(error, stdout) {
            if (error === null) {
                resolve(stdout);
            } else {
                reject(new Error(error.message, { cause: error }));
            }
        });
    });
}
const sharedPolicy = { maxRunBytes: 8, maxStoreBytes: 8, lockTimeoutMilliseconds: 5000 };

async function writeFromProcess(root: string, run: string): Promise<string> {
    const moduleUrl = new URL('../../../run/storage-admission.ts', import.meta.url);
    const script = `
        import { createNodeStorageAdmission } from ${JSON.stringify(moduleUrl.href)};
        const [root, run, policy] = process.argv.slice(1);
        const store = createNodeStorageAdmission(root, JSON.parse(policy), run);
        try {
            await store.write(root + '/' + run + '.json', '123456');
            console.log('written');
        } catch (error) {
            if (error.name !== 'StorageBudgetError') throw error;
            console.log(error.limit);
        }
    `;
    const stdout = await executeFile(process.execPath, [
        '--input-type=module',
        '--eval',
        script,
        root,
        run,
        JSON.stringify(sharedPolicy)
    ]);
    return stdout.trim();
}

async function interruptPublication(root: string, phase: 'after' | 'before'): Promise<void> {
    const moduleUrl = new URL('../../../run/storage-admission.ts', import.meta.url);
    const script = `
        import fs from 'node:fs/promises';
        import { syncBuiltinESMExports } from 'node:module';
        const rename = fs.rename;
        fs.rename = async function interrupt(source, target) {
            const interrupted = target.endsWith('/interrupted.json');
            if (interrupted && process.argv[3] === 'before') process.exit(17);
            await rename(source, target);
            if (interrupted && process.argv[3] === 'after') process.exit(17);
        };
        syncBuiltinESMExports();
        const { createNodeStorageAdmission } = await import(${JSON.stringify(moduleUrl.href)});
        const [root, policy] = process.argv.slice(1);
        const store = createNodeStorageAdmission(root, JSON.parse(policy), 'interrupted');
        await store.write(root + '/interrupted.json', '123456');
    `;
    try {
        await executeFile(process.execPath, [
            '--input-type=module',
            '--eval',
            script,
            root,
            JSON.stringify(sharedPolicy),
            phase
        ]);
    } catch (error: unknown) {
        if (error instanceof Error && error.cause instanceof Error && Reflect.get(error.cause, 'code') === 17) {
            return;
        }
        throw error;
    }
    throw new Error('Expected writer to exit before publication.');
}

async function retainCompletedArtifact(root: string, id: string, timestamp: string, content: string): Promise<string> {
    const store = createNodeStorageAdmission(root, sharedPolicy, id);
    const artifact = path.join(root, 'runs', id, 'artifact');
    await store.write(artifact, content);
    await store.completed(id, timestamp);
    return artifact;
}

function createQuotaLimitedAttachments(root: string): AttachmentStore {
    return createAttachmentStore({
        ...defaultAttachmentRetention(),
        storage: createNodeStorageAdmission(root, sharedPolicy, 'capture'),
        directory: path.join(root, 'runs', 'capture'),
        witnessDirectory: path.join(root, 'witnesses', 'capture'),
        projectRoot: root,
        work: [],
        captureTime() {
            return 0;
        },
        async checkpoint() {
            return undefined;
        }
    });
}

export const testNode = suite('storage admission', [
    test(
        'concurrent processes share one limit and the refused writer leaves no temporary file',
        async function (scope) {
            await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
            const results = await Promise.all([
                writeFromProcess(workspace.path, 'first-run'),
                writeFromProcess(workspace.path, 'second-run')
            ]);
            const entries = await readdir(workspace.path);
            const evidence = entries.filter(function isEvidence(name) {
                return name !== 'storage-admission';
            });
            scope.assert.deepEqual(
                [
                    results.toSorted(function ascending(left, right) {
                        return left.localeCompare(right);
                    }),
                    evidence.map(function (name) {
                        return path.extname(name);
                    })
                ],
                [ [ 'store', 'written' ], [ '.json' ] ]
            );
            return scope.assert.collect();
        }
    ),
    test('a rejected replacement preserves the previous UTF-8 bytes', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const store = createNodeStorageAdmission(workspace.path, sharedPolicy, 'run');
        const record = path.join(workspace.path, 'record.json');
        await store.write(record, 'ééé');
        let outcome = 'written';
        try {
            await store.write(record, '123');
        } catch (error: unknown) {
            outcome = error instanceof Error ? error.name : String(error);
        }
        scope.assert.deepEqual([ outcome, await store.read(record) ], [ 'StorageBudgetError', 'ééé' ]);
        return scope.assert.collect();
    }),
    test('discarding provisional capture releases its stored bytes', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const capture = path.join(workspace.path, 'capture');
        const record = path.join(workspace.path, 'record.json');
        const store = createNodeStorageAdmission(workspace.path, sharedPolicy, 'run');
        await store.create(capture, '');
        await store.append(capture, Buffer.from('12345678'));
        await store.remove(capture);
        await store.write(record, 'abcdefgh');
        scope.assert.equal(await store.read(record), 'abcdefgh');
        return scope.assert.collect();
    }),
    test('reclaims the oldest completed artifact before touching newer evidence', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const newest = await retainCompletedArtifact(workspace.path, 'new', '2026-03-01T00:00:00.000Z', 'new!');
        const oldest = await retainCompletedArtifact(workspace.path, 'old', '2026-02-01T00:00:00.000Z', 'old!');
        const store = createNodeStorageAdmission(workspace.path, sharedPolicy, 'writer');
        await store.write(path.join(workspace.path, 'new-evidence'), 'data');
        scope.assert.deepEqual([ await store.read(oldest), await store.read(newest) ], [ null, 'new!' ]);
        return scope.assert.collect();
    }),
    test('protects completed artifacts pinned by another writer', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const record = path.join(workspace.path, 'runs', 'source', 'artifact');
        const protectedRun = createNodeStorageAdmission(workspace.path, sharedPolicy, 'source');
        const reader = createNodeStorageAdmission(workspace.path, sharedPolicy, 'reader');
        await protectedRun.write(record, 'abcdefgh');
        await protectedRun.completed('source', '2026-02-01T00:00:00.000Z');
        await reader.pin('reader', [ 'source' ]);
        await scope.assert.rejects(async function exceedStore() {
            await reader.write(path.join(workspace.path, 'other'), 'x');
        }, { message: 'Storage budget exceeded for store: cannot reserve 1 bytes.' });
        await reader.releaseRunSpace('reader');
        return scope.assert.collect();
    }),
    test('adopts a changed store policy during explicit maintenance', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const original = createNodeStorageAdmission(workspace.path, sharedPolicy, null);
        await original.write(path.join(workspace.path, 'original'), '12345678');
        const policy = { ...defaultHistoryPolicy, ...sharedPolicy, maxStoreBytes: 16 };
        await maintainStoredEvidence(workspace.path, policy, 'adopt-policy', async function reconcileEmptyHistory() {
            return undefined;
        });
        const updated = createNodeStorageAdmission(workspace.path, policy, null);
        const second = path.join(workspace.path, 'after-maintenance');
        await updated.write(second, 'abcdefgh');
        scope.assert.equal(await updated.read(second), 'abcdefgh');
        return scope.assert.collect();
    }),
    test('an optional inline attachment reports a storage omission', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const store = createQuotaLimitedAttachments(workspace.path);
        const opened = await store.exchange('capture', {
            kind: 'open',
            contentKind: 'text',
            branch: null,
            owner: { kind: 'run' },
            producer: { kind: 'resource', name: 'capture' },
            metadata: { name: 'output', mediaType: 'text/plain' }
        });
        if (opened.kind !== 'opened') {
            throw new Error('Expected an open capture.');
        }
        await store.exchange('capture', {
            kind: 'write',
            writer: opened.writer,
            data: Buffer.from('over budget').toString('base64')
        });
        const closed = await store.exchange('capture', { kind: 'close', writer: opened.writer, reason: 'complete' });
        scope.assert.deepEqual(closed.kind === 'closed' ? closed.artifact.payload.content : closed, {
            kind: 'text',
            byteLength: 0,
            text: '',
            completion: { kind: 'incomplete', reason: 'storage-limit' }
        });
        return scope.assert.collect();
    }),
    test('an inline capture holds shared bytes until discarded', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const capture = createNodeStorageAdmission(workspace.path, sharedPolicy, 'capturing');
        const competing = createNodeStorageAdmission(workspace.path, sharedPolicy, 'competing');
        const record = path.join(workspace.path, 'competing.json');
        await capture.adjustCaptureSpace(6);
        const beforeDiscard = await writeFromProcess(workspace.path, 'competing');
        await capture.adjustCaptureSpace(-6);
        await competing.write(record, 'abcdefgh');
        scope.assert.deepEqual([ beforeDiscard, await competing.read(record) ], [ 'store', 'abcdefgh' ]);
        return scope.assert.collect();
    }),
    test('optional writes leave reserved completion space available to the record', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const store = createNodeStorageAdmission(workspace.path, sharedPolicy, 'run');
        const record = path.join(workspace.path, 'record.json');
        await store.beginRun('run', 3, 'policy');
        await store.write(path.join(workspace.path, 'artifact'), '12345');
        await store.writeRequired(record, 'abc');
        scope.assert.equal(await store.read(record), 'abc');
        return scope.assert.collect();
    }),
    test('reconciles an abandoned unpublished write before admitting a new write', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        await interruptPublication(workspace.path, 'before');
        const store = createNodeStorageAdmission(workspace.path, sharedPolicy, 'independent');
        const record = path.join(workspace.path, 'independent.json');
        await store.write(record, 'abcdefgh');
        const files = await readdir(workspace.path);
        const ordered = files.toSorted(function byName(left, right) {
            return left.localeCompare(right);
        });
        scope.assert.deepEqual(ordered, [ 'independent.json', 'storage-admission' ]);
        return scope.assert.collect();
    }),
    test('retains a published file when its writer dies before settlement', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        const record = path.join(workspace.path, 'interrupted.json');
        const original = createNodeStorageAdmission(workspace.path, sharedPolicy, 'interrupted');
        await original.write(record, 'z');
        await interruptPublication(workspace.path, 'after');
        const nextRun = createNodeStorageAdmission(workspace.path, sharedPolicy, 'next');
        await nextRun.write(path.join(workspace.path, 'next.json'), 'ab');
        scope.assert.equal(await nextRun.read(record), '123456');
        return scope.assert.collect();
    })
]);
