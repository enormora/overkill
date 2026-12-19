import { createHash, randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod/v4';
import { createNodeFileStore } from '../file-store.ts';
import type { RunOrigin } from '../run-record-header.ts';
import { hasFileError, hasWorktree, inspectStorePath, readProjectGit } from './project-store-location.ts';

const files = createNodeFileStore();
const identitySchema = z.uuid();

async function readIdentity(file: string): Promise<string | null> {
    const status = await inspectStorePath(file);
    if (status === null) {
        return null;
    }
    if (!status.isFile()) {
        throw new Error(`Invalid provenance file: ${file}`);
    }
    const contents = await files.read(file);
    return contents === null ? null : identitySchema.parse(contents.trim());
}

async function ensureIdentity(file: string): Promise<string> {
    const existing = await readIdentity(file);
    if (existing !== null) {
        return existing;
    }
    try {
        await files.create(file, `${randomUUID()}\n`);
    } catch (error: unknown) {
        if (!hasFileError(error, 'EEXIST')) {
            throw error;
        }
    }
    return identitySchema.parse(await readIdentity(file));
}

export async function readStoredProjectId(directory: string): Promise<string | null> {
    return await readIdentity(path.join(directory, 'project-id'));
}

type GitCheckout = Pick<RunOrigin, 'branch' | 'checkout' | 'revision' | 'worktree'>;

async function readGitFact(root: string, gitArguments: readonly string[]): Promise<string | null> {
    try {
        const output = await readProjectGit(root, gitArguments);
        return output.trim();
    } catch {
        return null;
    }
}

async function registerGitCheckout(directory: string): Promise<string | null> {
    try {
        return await ensureIdentity(path.join(directory, 'overkill-checkout-id'));
    } catch (error: unknown) {
        if (
            [ 'EACCES', 'EPERM', 'EROFS' ].some(function (code) {
                return hasFileError(error, code);
            })
        ) {
            return null;
        }
        throw error;
    }
}

async function describeGitCheckout(root: string, worktree: string, directory: string): Promise<GitCheckout | null> {
    const checkout = await registerGitCheckout(directory);
    if (checkout === null) {
        return null;
    }
    const [ branch, revision ] = await Promise.all([
        readGitFact(root, [ 'symbolic-ref', '--quiet', '--short', 'HEAD' ]),
        readGitFact(root, [ 'rev-parse', '--verify', 'HEAD' ])
    ]);
    return { checkout, worktree: await realpath(worktree), branch, revision };
}

function isAbsoluteGitDirectory(value: string | undefined): value is string {
    return value !== undefined && path.isAbsolute(value);
}

async function gitCheckoutLocation(root: string): Promise<readonly [string, string] | null> {
    if (!await hasWorktree(root)) {
        return null;
    }
    const location = await readGitFact(root, [ 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir' ]);
    const [ worktree, administrativeDirectory ] = location?.split(/\r?\n/u) ?? [];
    if (!isAbsoluteGitDirectory(worktree) || !isAbsoluteGitDirectory(administrativeDirectory)) {
        return null;
    }
    return [ worktree, administrativeDirectory ];
}

async function localCheckoutMarker(directory: string, root: string): Promise<string> {
    const { dev, ino, birthtimeNs } = await stat(root, { bigint: true });
    const key = createHash('sha256')
        .update(JSON.stringify([ root, String(dev), String(ino), String(birthtimeNs) ]))
        .digest('hex');
    return path.join(directory, 'checkouts', key);
}

export async function recordRunOrigin(directory: string, root: string, cwd: string): Promise<RunOrigin> {
    const projectRoot = await realpath(root);
    const location = await gitCheckoutLocation(projectRoot);
    const git = location === null ? null : await describeGitCheckout(projectRoot, ...location);
    const checkout = git ?? {
        checkout: await ensureIdentity(await localCheckoutMarker(directory, projectRoot)),
        worktree: projectRoot,
        branch: null,
        revision: null
    };
    const project = await ensureIdentity(path.join(directory, 'project-id'));
    return { ...checkout, project, projectRoot, cwd };
}

export async function readStoredCheckout(directory: string, root: string): Promise<string | null> {
    const projectRoot = await realpath(root);
    const location = await gitCheckoutLocation(projectRoot);
    const git = location === null ? null : await readIdentity(path.join(location[1], 'overkill-checkout-id'));
    return git ?? await readIdentity(await localCheckoutMarker(directory, projectRoot));
}
