import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { TypeScriptConfigProject, TypeScriptProjectSources } from './config-definition.ts';
import { projectPath, resolveProjectFiles } from './config-project.ts';
import { readInstalledTypePackages } from './installed-type-packages.ts';
import { registerTypeScriptProject } from './typescript-config-project.ts';

const { resolve: resolveModule } = createRequire(import.meta.url);

async function readTypeScriptLibraries(): Promise<ReadonlyMap<string, string>> {
    const directory = path.dirname(resolveModule('typescript'));
    const names = await readdir(directory);
    const libraries = names.filter(function isLibrary(name) {
        return /^lib\..*d\.ts$/u.test(name);
    });
    return new Map(
        await Promise.all(libraries.map(async function readLibrary(name): Promise<[string, string]> {
            const filename = path.join(directory, name);
            return [ filename, await readFile(filename, 'utf8') ];
        }))
    );
}

async function readNamedFile(root: string, filename: string): Promise<[string, string]> {
    const resolved = projectPath(root, filename);
    try {
        return [ filename, await readFile(resolved, 'utf8') ];
    } catch (error) {
        throw new TypeError(`Project file ${filename} could not be read.`, { cause: error });
    }
}

export async function loadTypeScriptProject(sources: TypeScriptProjectSources): Promise<TypeScriptConfigProject> {
    if (!path.isAbsolute(sources.root)) {
        throw new TypeError('TypeScript project roots must be absolute.');
    }
    const root = path.resolve(sources.root);
    const namedFiles = await Promise.all(sources.files.map(async function readFromRoot(filename) {
        return await readNamedFile(root, filename);
    }));
    const files = resolveProjectFiles(root, { ...Object.fromEntries(namedFiles), ...sources.virtualFiles });
    const installed = await readInstalledTypePackages(root, sources.packages);
    const libraries = await readTypeScriptLibraries();
    const { createTypeScriptProjectPrograms } = await import('./typescript-project-programs.ts');
    return registerTypeScriptProject(
        root,
        createTypeScriptProjectPrograms(
            root,
            { ...installed, files: new Map([ ...libraries, ...installed.files ]) },
            files
        )
    );
}
