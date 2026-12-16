import { execFile } from 'node:child_process';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, test } from '@overkill-dev/test';
import { inHistoryProject } from '../../../test-support/history-cli-fixture.ts';
import { writeFailingTest } from '../../../test-support/history-show-fixture.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';
import { createProjectStoreAccess } from '../../../run/project-store.ts';
import { resolveGitExecutable } from '../../../run/project-store-location.ts';
import { readProcessEnvironment } from '../../../run/node-host-readers.ts';

async function executeGit(args: readonly string[], cwd: string): Promise<void> {
    const executable = await resolveGitExecutable(readProcessEnvironment(process).PATH ?? '');
    await new Promise<void>(function run(resolve, reject) {
        execFile(executable, args, { cwd }, function complete(error) {
            if (error === null) {
                resolve();
            } else {
                reject(new Error(error.message, { cause: error }));
            }
        });
    });
}

async function createLinkedWorktree(repository: string, linked: string): Promise<void> {
    await mkdir(repository);
    await executeGit([ 'init' ], repository);
    await executeGit([
        '-c',
        'user.name=Overkill Test',
        '-c',
        'user.email=overkill@example.invalid',
        'commit',
        '--no-gpg-sign',
        '--allow-empty',
        '-m',
        'Fixture'
    ], repository);
    await executeGit([ 'worktree', 'add', '--detach', linked ], repository);
}

function recordedId(stdout: string): string {
    const id = stdout.split('\n', 2)[1]?.split('\t', 1)[0];
    if (id === undefined || !/^[0-9A-Z]{26}$/u.test(id)) {
        throw new Error(`Expected a recorded run id: ${stdout}`);
    }
    return id;
}

async function recordRun(cwd: string): Promise<string> {
    const testFile = await writeFailingTest(cwd, [ 'shared evidence' ], 'complete');
    await writeFile(join(cwd, 'covered.ts'), 'export const covered = 42;');
    await appendFile(testFile, "\nimport './covered.ts';\n");
    const run = await executeOverkillCommand([
        'run',
        '--profile',
        'unit',
        '--record',
        '--coverage',
        'example.ts'
    ], { cwd });
    if (run.code !== 1) {
        throw new Error(run.stderr);
    }
    const list = await executeOverkillCommand([ 'history', 'list' ], { cwd });
    return recordedId(list.stdout);
}

export const testNode = suite('shared project store', [
    test('opens a recorded run from a nested directory in a linked worktree', async function (scope) {
        const output = await inHistoryProject(async function (workspace) {
            const repository = join(workspace, 'repository');
            const linked = join(workspace, 'linked');
            await createLinkedWorktree(repository, linked);
            const id = await recordRun(linked);
            const nested = join(repository, 'nested');
            await mkdir(nested);
            const inspection = await executeOverkillCommand([ 'history', 'show', id ], { cwd: nested });
            return inspection.stdout;
        });
        scope.assert.includes(output, 'shared evidence');
        return scope.assert.collect();
    }),
    test('anchors an explicit local override at the nearest config', async function (scope) {
        const output = await inHistoryProject(async function (cwd) {
            const directory = join(cwd, 'nested');
            await mkdir(directory);
            await writeFile(
                join(cwd, 'overkill.config.js'),
                "export const config = { runtimeStateDir: 'local-state' };"
            );
            const store = createProjectStoreAccess(cwd, { runtimeStateDir: 'local-state' });
            await mkdir(join(await store.writeDirectory(), 'runs'), { recursive: true });
            await writeFile(join(cwd, 'local-state', 'runs', 'damaged.json'), '{');
            const inspection = await executeOverkillCommand([ 'history', 'show', 'damaged' ], { cwd: directory });
            return inspection.stderr;
        });
        scope.assert.match(output, /Cannot read|Corrupt|Invalid run record/iu);
        return scope.assert.collect();
    }),
    test('uses a distinct store for a nested project', async function (scope) {
        await inHistoryProject(async function (cwd) {
            await executeGit([ 'init' ], cwd);
            const nested = join(cwd, 'package');
            await mkdir(nested);
            const root = createProjectStoreAccess(cwd, { runtimeStateDir: null });
            const child = createProjectStoreAccess(cwd, { runtimeStateDir: null, storageProjectRoot: nested });
            scope.assert.notEqual(await root.readDirectory(), await child.readDirectory());
        });
        return scope.assert.collect();
    }),
    test('rejects a second namespace at the same custom location', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const directory = join(cwd, 'shared');
            const first = createProjectStoreAccess(cwd, { runtimeStateDir: { directory, projectNamespace: 'first' } });
            const second = createProjectStoreAccess(cwd, {
                runtimeStateDir: { directory, projectNamespace: 'second' }
            });
            await first.writeDirectory();
            await scope.assert.rejects(second.readDirectory, { message: /Project namespace does not match/u });
        });
        return scope.assert.collect();
    })
]);
