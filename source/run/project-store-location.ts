import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, constants, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeStateDirectory } from '../config/history-policy.ts';
import { runtimeStatePath } from '../config/types.ts';
import { readProcessEnvironment } from './node-host-readers.ts';
import { isPathInside } from './path-containment.ts';

type ProjectNamespace = {
    readonly kind: 'git-project' | 'named-custom';
    readonly identity: string;
};

export type ProjectStoreLocation = {
    readonly directory: string;
    readonly projectRoot: string;
    readonly namespace: ProjectNamespace | null;
    readonly commonDirectory: string | null;
};

export function hasFileError(error: unknown, code: string): boolean {
    return error instanceof Error && Reflect.get(error, 'code') === code;
}

export async function inspectStorePath(target: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
    try {
        return await lstat(target);
    } catch (error: unknown) {
        if (hasFileError(error, 'ENOENT')) {
            return null;
        }
        throw error;
    }
}

export async function hasWorktree(start: string): Promise<boolean> {
    let directory = start;
    for (;;) {
        if (await inspectStorePath(path.join(directory, '.git')) !== null) {
            return true;
        }
        const parent = path.dirname(directory);
        if (parent === directory) {
            return false;
        }
        directory = parent;
    }
}

async function readExecutablePath(candidate: string): Promise<string | null> {
    const executable = await realpath(candidate);
    const status = await inspectStorePath(executable);
    if (status?.isFile() !== true) {
        return null;
    }
    await access(executable, constants.X_OK);
    return executable;
}

async function findExecutable(candidate: string): Promise<string | null> {
    try {
        return await readExecutablePath(candidate);
    } catch (error: unknown) {
        if (hasFileError(error, 'EACCES') || hasFileError(error, 'ENOENT')) {
            return null;
        }
        throw error;
    }
}

export async function resolveGitExecutable(searchPath: string): Promise<string> {
    const name = process.platform === 'win32' ? 'git.exe' : 'git';
    const directories = searchPath.split(path.delimiter).filter(path.isAbsolute);
    for (const directory of directories) {
        const executable = await findExecutable(path.join(directory, name));
        if (executable !== null) {
            return executable;
        }
    }
    throw new Error('Git executable is unavailable on PATH.');
}

export async function readProjectGit(cwd: string, gitArguments: readonly string[]): Promise<string> {
    const locationOverrides = new Set([ 'GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_CEILING_DIRECTORIES' ]);
    const env = Object.fromEntries(
        Object.entries(readProcessEnvironment(process)).filter(function isInherited([ name ]) {
            return !locationOverrides.has(name);
        })
    );
    const executable = await resolveGitExecutable(env.PATH ?? '');
    return await new Promise(function readDirectories(resolve, reject) {
        execFile(
            executable,
            gitArguments,
            { cwd, env, timeout: 5000 },
            function complete(error, stdout) {
                if (error === null) {
                    resolve(stdout);
                } else {
                    reject(new Error(error.message, { cause: error }));
                }
            }
        );
    });
}

async function readGitDirectories(cwd: string): Promise<readonly [string, string]> {
    const output = await readProjectGit(cwd, [
        'rev-parse',
        '--path-format=absolute',
        '--show-toplevel',
        '--git-common-dir'
    ]);
    const [ worktree, common, ...extra ] = output.replace(/\r?\n$/u, '').split(/\r?\n/u);
    if (
        worktree === undefined || common === undefined || extra.length > 0 ||
        !path.isAbsolute(worktree) || !path.isAbsolute(common)
    ) {
        throw new Error('Git returned invalid worktree or common directory paths.');
    }
    return await Promise.all([ realpath(worktree), realpath(common) ]);
}

async function resolveProjectDirectory(candidate: string): Promise<string> {
    try {
        return await realpath(candidate);
    } catch (error: unknown) {
        if (hasFileError(error, 'ENOENT')) {
            return candidate;
        }
        throw error;
    }
}

function localStoreLocation(root: string, override: RuntimeStateDirectory): ProjectStoreLocation {
    const named = typeof override === 'object' && override !== null;
    return {
        projectRoot: root,
        directory: path.resolve(root, runtimeStatePath(override)),
        namespace: named ? { kind: 'named-custom', identity: override.projectNamespace } : null,
        commonDirectory: null
    };
}

async function gitStoreLocation(root: string, projectRoot: string | null): Promise<ProjectStoreLocation> {
    const [ worktree, commonDirectory ] = await readGitDirectories(root);
    const canonicalRoot = projectRoot === null ? worktree : root;
    if (!isPathInside(worktree, canonicalRoot)) {
        throw new Error('The project root is outside the Git worktree.');
    }
    const relative = path.relative(worktree, canonicalRoot).split(path.sep).join('/');
    const identity = relative === '' ? '.' : relative;
    const key = createHash('sha256').update(identity).digest('hex');
    return {
        projectRoot: canonicalRoot,
        directory: path.join(commonDirectory, 'overkill', key),
        namespace: { kind: 'git-project', identity },
        commonDirectory
    };
}

export async function resolveProjectStoreLocation(
    cwd: string,
    projectRoot: string | null,
    override: RuntimeStateDirectory
): Promise<ProjectStoreLocation> {
    const root = await resolveProjectDirectory(path.resolve(cwd, projectRoot ?? '.'));
    if (override !== null || !await hasWorktree(root)) {
        return localStoreLocation(root, override);
    }
    return await gitStoreLocation(root, projectRoot);
}
