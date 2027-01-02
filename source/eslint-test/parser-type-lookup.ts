import path from 'node:path';
import { z } from 'zod';
import type { ProgramLookup, ProgramRequest, ServiceLookup } from './typescript-config-project.ts';

const nearestProject: ServiceLookup = {
    kind: 'service',
    allowDefaultProject: [],
    defaultProject: 'tsconfig.json'
};
const serviceOptionsSchema = z.object({
    allowDefaultProject: z.array(z.string()).default([]),
    defaultProject: z.string().default(nearestProject.defaultProject)
});
const projectSchema = z.union([ z.boolean(), z.string(), z.array(z.string()) ]);
const parserOptionsSchema = z.object({
    filePath: z.string(),
    programs: z.unknown().optional(),
    project: projectSchema.nullish(),
    projectService: z.union([ z.boolean(), serviceOptionsSchema ]).nullish(),
    tsconfigRootDir: z.string().optional(),
    extraFileExtensions: z.array(z.string()).default([]),
    ecmaFeatures: z.object({ jsx: z.boolean().default(false) }).nullish()
})
    .readonly();
type ParserOptions = z.output<typeof parserOptionsSchema>;

function serviceLookup(options: ParserOptions): ServiceLookup | null {
    const { projectService } = options;
    if (typeof projectService === 'object' && projectService !== null) {
        return { kind: 'service', ...projectService };
    }
    return projectService === true ? nearestProject : null;
}

function resolveConfigPath(configRoot: string, configPath: string): string {
    if (/[!*?[\]{}]/u.test(configPath)) {
        throw new TypeError('Name each parserOptions.project file exactly. Globs are not supported.');
    }
    return path.resolve(configRoot, configPath);
}

function projectLookup(options: ParserOptions, root: string): ProgramLookup | null {
    const { project, tsconfigRootDir = root } = options;
    if (typeof project === 'boolean') {
        return project ? nearestProject : null;
    }
    if (project === undefined || project === null) {
        return null;
    }
    return {
        kind: 'named',
        configPaths: [ project ].flat().map(function resolveConfig(configPath) {
            return resolveConfigPath(tsconfigRootDir, configPath);
        })
    };
}

function selectLookup(options: ParserOptions, root: string): ProgramLookup | null {
    const hasAuthoredPrograms = options.programs !== undefined && options.programs !== null;
    return hasAuthoredPrograms ? null : serviceLookup(options) ?? projectLookup(options, root);
}

export function readTypeLookup(
    code: string,
    parserOptions: Readonly<Record<string, unknown>>,
    root: string
): ProgramRequest | null {
    const options = parserOptionsSchema.parse(parserOptions);
    const lookup = selectLookup(options, root);
    return lookup === null ? null : {
        filePath: options.filePath,
        code,
        jsx: options.ecmaFeatures?.jsx ?? false,
        extraFileExtensions: options.extraFileExtensions,
        lookup
    };
}
