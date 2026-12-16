import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isPathInside } from './path-containment.ts';
import { isStoreRelativePath } from './record-evidence-location.ts';
import { invalidRequest } from './run-errors.ts';

export type ReplayModuleProject = { readonly original: string | null; readonly current: string; };

export async function bindReplayModule(url: string, project: ReplayModuleProject): Promise<string> {
    if (!url.startsWith('file:')) {
        return invalidRequest('Recorded implementation requires a file module in the selected project.');
    }
    const original = project.original ?? project.current;
    const relative = path.relative(original, fileURLToPath(url)).split(path.sep).join('/');
    if (!isStoreRelativePath(relative)) {
        return invalidRequest('Recorded implementation module is outside the selected project.');
    }
    const root = await realpath(project.current);
    const module = await realpath(path.resolve(root, relative));
    return isPathInside(root, module)
        ? pathToFileURL(module).href
        : invalidRequest('Recorded implementation module is outside the selected project.');
}
