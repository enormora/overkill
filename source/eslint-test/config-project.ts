import path from 'node:path';
import type { ConfigInput, ConfigProject } from './config-definition.ts';
import { readTypeScriptProject } from './typescript-config-project.ts';
import type { ProjectFiles } from './project-file-tree.ts';

const virtualRoot = path.resolve('.overkill-eslint-project');

export function projectPath(root: string, filename: string): string {
    if (filename.trim() === '' || path.isAbsolute(filename) || filename.includes('\\')) {
        throw new TypeError('Project filenames must be nonempty relative paths using forward slashes.');
    }
    const resolved = path.resolve(root, filename);
    const relative = path.relative(root, resolved);
    if (relative === '' || relative.split(path.sep)[0] === '..') {
        throw new TypeError('Project filenames must stay inside the project root.');
    }
    return resolved;
}

function rejectDirectoryConflicts(files: ProjectFiles): void {
    const filenames = Array.from(files.keys());
    for (const filename of filenames) {
        if (
            filenames.some(function isInside(other) {
                return other.startsWith(filename + path.sep);
            })
        ) {
            throw new TypeError('Project files must not conflict with directories.');
        }
    }
}

export function resolveProjectFiles(root: string, files: Readonly<Record<string, string>>): ProjectFiles {
    const resolvedFiles = new Map<string, string>();
    for (const [ filename, code ] of Object.entries(files)) {
        const resolved = projectPath(root, filename);
        if (resolvedFiles.has(resolved) || filename.toLowerCase().split('/').includes('node_modules')) {
            throw new TypeError('Project file paths must be unique and must not declare node_modules.');
        }
        resolvedFiles.set(resolved, code);
    }
    rejectDirectoryConflicts(resolvedFiles);
    return resolvedFiles;
}

export function projectRoot(project: ConfigProject): string {
    return project.kind === 'typescript' ? project.root : virtualRoot;
}

export function projectFiles(project: ConfigProject): ProjectFiles {
    return project.kind === 'typescript'
        ? readTypeScriptProject(project).files
        : resolveProjectFiles(virtualRoot, project.files);
}

export function projectText(project: ConfigProject, filename: string): string {
    const text = projectFiles(project).get(projectPath(projectRoot(project), filename));
    if (text === undefined) {
        throw new TypeError(`Project file ${filename} does not exist.`);
    }
    return text;
}

export function trialFiles(project: ConfigProject, input: ConfigInput): ProjectFiles {
    const root = projectRoot(project);
    const companions = resolveProjectFiles(root, input.files);
    const source = resolveProjectFiles(root, { [input.filename]: input.code });
    const files = new Map([ ...projectFiles(project), ...companions, ...source ]);
    rejectDirectoryConflicts(files);
    return files;
}
