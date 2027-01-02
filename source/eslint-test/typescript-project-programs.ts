import path from 'node:path';
import type ts from 'typescript';
import type { InstalledFiles, ProjectFiles } from './project-file-tree.ts';
import { readTypeScriptConfig } from './typescript-config-file.ts';
import type { LoadedTypeScriptProject } from './typescript-config-project.ts';
import { createNamedPrograms } from './typescript-named-programs.ts';
import { createTypeScriptProjectHost, type TypeScriptProjectHost } from './typescript-project-host.ts';
import { createServicePrograms } from './typescript-service-programs.ts';

function readProjectConfigs(
    host: TypeScriptProjectHost,
    files: ProjectFiles
): readonly Readonly<ts.ParsedCommandLine>[] {
    return Array
        .from(files.keys())
        .filter(function isTypeScriptConfig(filename) {
            return /^tsconfig.*\.json$/u.test(path.basename(filename));
        })
        .map(function readConfig(filename) {
            return readTypeScriptConfig(host, filename, []);
        });
}

export function createTypeScriptProjectPrograms(
    root: string,
    installed: InstalledFiles,
    files: ProjectFiles
): LoadedTypeScriptProject {
    const host = createTypeScriptProjectHost(root, installed);
    host.replaceProjectFiles(files);
    const firstFilenames = readProjectConfigs(host, files).flatMap(function firstFilename(config) {
        return config.fileNames.slice(0, 1);
    });
    const servicePrograms = createServicePrograms(host);
    servicePrograms.prepare(firstFilenames);
    const namedPrograms = createNamedPrograms(host);

    return {
        files,
        withFiles(nextFiles, run) {
            host.replaceProjectFiles(nextFiles);
            try {
                return run();
            } finally {
                servicePrograms.close();
                namedPrograms.close();
            }
        },
        openPrograms(request) {
            return request.lookup.kind === 'service'
                ? servicePrograms.open(request, request.lookup)
                : namedPrograms.open(request, request.lookup);
        }
    };
}
