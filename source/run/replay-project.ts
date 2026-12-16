import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { resolveStoreProjectRoot } from './project-store.ts';
import { readStoredProjectId } from './run-origin.ts';
import { isPathInside } from './path-containment.ts';
import { isStoreRelativePath } from './record-evidence-location.ts';
import { invalidRequest } from './run-errors.ts';
import type { ReplayRunCommand } from './replay-types.ts';
import type { ReplayRunRecord } from './replay-record-types.ts';

async function bindCollectionDirectory(root: string, directory: string): Promise<string> {
    if (directory === '.') {
        return await realpath(root);
    }
    if (!isStoreRelativePath(directory)) {
        return invalidRequest('Recorded collection directory is invalid.');
    }
    const selected = await realpath(path.resolve(root, directory));
    return isPathInside(root, selected)
        ? selected
        : invalidRequest('Recorded collection directory escapes the project.');
}

export async function selectReplayProject(
    input: Pick<ReplayRunCommand, 'config' | 'cwd'>,
    record: ReplayRunRecord,
    directory: string
): Promise<string> {
    if (record.origin === null) {
        return await realpath(input.cwd);
    }
    if (await readStoredProjectId(directory) !== record.origin.project) {
        invalidRequest('Recorded run belongs to a different project store.');
    }
    if (record.collectionDirectory === null) {
        return await realpath(input.cwd);
    }
    const root = await resolveStoreProjectRoot(input.cwd, input.config);
    return await bindCollectionDirectory(root, record.collectionDirectory);
}
