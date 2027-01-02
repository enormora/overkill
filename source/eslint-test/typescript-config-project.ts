import type { Program } from 'typescript';
import type { TypeScriptConfigProject } from './config-definition.ts';
import type { ProjectFiles } from './project-file-tree.ts';
import { typeScriptProjectBrand } from './typescript-project-brand.ts';

export type NamedLookup = { readonly kind: 'named'; readonly configPaths: readonly string[]; };
export type ServiceLookup = {
    readonly kind: 'service';
    readonly allowDefaultProject: readonly string[];
    readonly defaultProject: string;
};
export type ProgramLookup = NamedLookup | ServiceLookup;
export type ProgramRequest = {
    readonly filePath: string;
    readonly code: string;
    readonly jsx: boolean;
    readonly extraFileExtensions: readonly string[];
    readonly lookup: ProgramLookup;
};
export type ProgramSource<Lookup extends ProgramLookup> = {
    readonly open: (request: ProgramRequest, lookup: Lookup) => readonly Program[];
    readonly close: () => void;
};
export type LoadedTypeScriptProject = {
    readonly files: ProjectFiles;
    readonly withFiles: <Result>(files: ProjectFiles, run: () => Result) => Result;
    readonly openPrograms: (request: ProgramRequest) => readonly Program[];
};

const loadedProjects = new WeakMap<WeakKey, LoadedTypeScriptProject>();

export function registerTypeScriptProject(root: string, loaded: LoadedTypeScriptProject): TypeScriptConfigProject {
    const project: TypeScriptConfigProject = Object.freeze({
        kind: 'typescript',
        root,
        [typeScriptProjectBrand]: true as const
    });
    loadedProjects.set(project, loaded);
    return project;
}

export function readTypeScriptProject(project: TypeScriptConfigProject): LoadedTypeScriptProject {
    const loaded = loadedProjects.get(project);
    if (loaded === undefined) {
        throw new TypeError('TypeScript projects must come from loadTypeScriptProject(...).');
    }
    return loaded;
}
