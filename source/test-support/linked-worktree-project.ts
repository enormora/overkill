import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectHistoryPolicy } from '../config/history-policy.ts';
import { readProcessEnvironment } from '../run/node-host-readers.ts';
import { resolveGitExecutable } from '../run/project-store-location.ts';
import { createProjectStoreAccess } from '../run/project-store.ts';
import { inHistoryProject } from './history-cli-fixture.ts';
import { writeFailingTest } from './history-show-fixture.ts';
import {
    executeCheckoutOverkillBinary,
    executeOverkillCommand,
    type CommandOutput
} from './overkill-command-fixture.ts';

export async function executeGit(args: readonly string[], cwd: string): Promise<void> {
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

export async function createLinkedWorktree(repository: string, linked: string): Promise<void> {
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

export async function recordRun(cwd: string, coverage: boolean): Promise<string> {
    const testFile = await writeFailingTest(cwd, [ 'shared evidence' ], 'complete');
    await appendFile(
        join(cwd, 'overkill.config.js'),
        '\nconfig.profiles.unit.timeouts = { collectionMilliseconds: 10000 };\n'
    );
    await writeFile(join(cwd, 'covered.ts'), 'export const covered = 42;');
    await appendFile(testFile, "\nimport './covered.ts';\n");
    const run = await executeOverkillCommand([
        'run',
        '--profile',
        'unit',
        '--record',
        ...coverage ? [ '--coverage' ] : [],
        'example.ts'
    ], { cwd });
    if (run.code !== 1) {
        throw new Error(run.stderr);
    }
    const list = await executeOverkillCommand([ 'history', 'list' ], { cwd });
    return recordedId(list.stdout);
}

export async function readRecordedCheckout(cwd: string, id: string): Promise<string> {
    const history = await executeOverkillCommand([ 'history', 'list' ], { cwd });
    const checkout = history
        .stdout
        .split('\n')
        .find(function matchesRun(line) {
            return line.startsWith(`${id}\t`);
        })
        ?.split('\t')
        .at(-1);
    if (checkout === undefined || checkout === '') {
        throw new Error('Expected a recorded checkout.');
    }
    return checkout;
}

const processTimeoutMilliseconds = 60_000;

type LinkedWorktrees = { readonly repository: string; readonly linked: string; };

export async function inLinkedWorktrees<Result>(
    operation: (worktrees: LinkedWorktrees) => Promise<Result>
): Promise<Result> {
    return await inHistoryProject(async function (workspace) {
        const worktrees = { repository: join(workspace, 'repository'), linked: join(workspace, 'linked') };
        await createLinkedWorktree(worktrees.repository, worktrees.linked);
        return await operation(worktrees);
    });
}

export async function writeFailingProject(
    cwd: string,
    titles: readonly string[],
    history: ProjectHistoryPolicy
): Promise<void> {
    await writeFailingTest(cwd, titles, 'complete');
    await appendFile(
        join(cwd, 'overkill.config.js'),
        `\nconfig.profiles.unit.timeouts = { collectionMilliseconds: 10000 };\nconfig.history = ${
            JSON.stringify(history)
        };\n`
    );
}

export async function writeProjectWithPolicy(cwd: string, history: ProjectHistoryPolicy): Promise<void> {
    await writeFailingProject(cwd, [ 'shared evidence' ], history);
}

export async function writePassingProject(cwd: string): Promise<void> {
    await writeProjectWithPolicy(cwd, {});
    const testFile = join(cwd, 'example.ts');
    const failing = await readFile(testFile, 'utf8');
    await writeFile(testFile, failing.replace('"actual"', '"expected"'));
}

export const recordedTests = [ 'run', '--profile', 'unit', '--record', 'example.ts' ] as const;

export async function executeRecordedTests(cwd: string): Promise<CommandOutput> {
    return await executeOverkillCommand(recordedTests, { cwd });
}

export async function executeRecordedTestsInChildProcess(cwd: string): Promise<CommandOutput> {
    return await executeCheckoutOverkillBinary(recordedTests, { cwd }, processTimeoutMilliseconds);
}

export async function sharedStoreDirectory(cwd: string): Promise<string> {
    return await createProjectStoreAccess(cwd, { runtimeStateDir: null }).readDirectory();
}

type ListedRun = { readonly id: string; readonly status: string; readonly replay: string; };

const listedColumnCount = 8;

function parseListedRun(line: string): ListedRun {
    const columns = line.split('\t', listedColumnCount);
    const [ id = '' ] = columns;
    const [ status = '', , replay = '' ] = columns.slice(4);
    return { id, status, replay };
}

export async function listRecordedRuns(cwd: string, scope: 'checkout' | 'project'): Promise<readonly ListedRun[]> {
    const listed = await executeOverkillCommand([ 'history', 'list', '--scope', scope ], { cwd });
    return listed.stdout.trim().split('\n').slice(1).map(parseListedRun);
}
