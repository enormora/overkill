import { execFile } from 'node:child_process';
import { mkdtempDisposable, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { suite, test } from '@overkill-dev/test';
import { createNodeStorageAdmission } from '../../../run/storage-admission.ts';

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

async function interruptPublication(root: string): Promise<void> {
    const moduleUrl = new URL('../../../run/storage-admission.ts', import.meta.url);
    const script = `
        import fs from 'node:fs/promises';
        import { syncBuiltinESMExports } from 'node:module';
        const rename = fs.rename;
        fs.rename = async function interrupt(source, target) {
            if (target.endsWith('/interrupted.json')) process.exit(17);
            await rename(source, target);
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
            JSON.stringify(sharedPolicy)
        ]);
    } catch (error: unknown) {
        if (error instanceof Error && error.cause instanceof Error && Reflect.get(error.cause, 'code') === 17) {
            return;
        }
        throw error;
    }
    throw new Error('Expected writer to exit before publication.');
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
        await store.completionSpace('run', 3);
        await store.write(path.join(workspace.path, 'artifact'), '12345');
        await store.writeRequired(record, 'abc');
        scope.assert.equal(await store.read(record), 'abc');
        return scope.assert.collect();
    }),
    test('an interrupted publication leaves its charge reserved for other processes', async function (scope) {
        await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'overkill-admission-'));
        await interruptPublication(workspace.path);
        const store = createNodeStorageAdmission(workspace.path, sharedPolicy, 'independent');
        const record = path.join(workspace.path, 'independent.json');
        await store.write(record, '12');
        await scope.assert.rejects(async function exceedStore() {
            await store.write(path.join(workspace.path, 'overflow.json'), '3');
        }, { message: 'Storage budget exceeded for store: cannot reserve 1 bytes.' });
        return scope.assert.collect();
    })
]);
