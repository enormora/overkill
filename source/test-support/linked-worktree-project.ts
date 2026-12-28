import { execFile } from 'node:child_process';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectHistoryPolicy } from '../config/history-policy.ts';
import { readProcessEnvironment } from '../run/node-host-readers.ts';
import { resolveGitExecutable } from '../run/project-store-location.ts';
import { inHistoryProject } from './history-cli-fixture.ts';
import { writeFailingTest } from './history-show-fixture.ts';
import { executeOverkillCommand, type CommandOutput } from './overkill-command-fixture.ts';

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

export async function writeProjectWithPolicy(cwd: string, history: ProjectHistoryPolicy): Promise<void> {
    await writeFailingTest(cwd, [ 'shared evidence' ], 'complete');
    await appendFile(
        join(cwd, 'overkill.config.js'),
        `\nconfig.profiles.unit.timeouts = { collectionMilliseconds: 10000 };\nconfig.history = ${
            JSON.stringify(history)
        };\n`
    );
}

export async function executeRecordedTests(cwd: string): Promise<CommandOutput> {
    return await executeOverkillCommand([ 'run', '--profile', 'unit', '--record', 'example.ts' ], { cwd });
}
