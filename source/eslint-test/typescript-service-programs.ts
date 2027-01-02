import path from 'node:path';
import { createProjectService } from '@typescript-eslint/project-service';
import ts from 'typescript';
import type { ProgramRequest, ProgramSource, ServiceLookup } from './typescript-config-project.ts';
import { describeFileExtensions, extraScriptKind, readTypeScriptConfig } from './typescript-config-file.ts';
import type { TypeScriptProjectHost } from './typescript-project-host.ts';

function allowsDefaultProject(filename: string, lookup: ServiceLookup): boolean {
    return lookup.allowDefaultProject.some(function matchesFile(pattern) {
        return path.matchesGlob(filename, pattern);
    });
}

type ServicePrograms = ProgramSource<ServiceLookup> & {
    readonly prepare: (filenames: readonly string[]) => void;
};

export function createServicePrograms(host: TypeScriptProjectHost): ServicePrograms {
    const { service } = createProjectService({ host: host.system, tsconfigRootDir: host.root });
    const openFiles = new Set<string>();
    let configuredExtensions = '';

    function configureExtensions(extensions: readonly string[]): void {
        const requestedExtensions = extensions.join('\n');
        if (requestedExtensions !== configuredExtensions) {
            service.setHostConfiguration({ extraFileExtensions: describeFileExtensions(extensions) });
            configuredExtensions = requestedExtensions;
        }
    }
    function configureDefaultProject(configPath: string): void {
        const options = host.system.fileExists(configPath)
            ? readTypeScriptConfig(host, configPath, []).options
            : {};
        Reflect.apply(service.setCompilerOptionsForInferredProjects, service, [ options ]);
    }
    function openFile(request: ProgramRequest, hasDefaultProject: boolean): void {
        openFiles.add(request.filePath);
        const opened = service.openClientFile(
            request.filePath,
            request.code,
            extraScriptKind(request),
            host.root
        );
        if (!hasDefaultProject && opened.configFileName === undefined) {
            const filename = path.relative(host.root, request.filePath);
            throw new TypeError(`${filename} is not included in any loaded tsconfig.json.`);
        }
    }
    function openProgram(filePath: string): ts.Program | undefined {
        const project = service.getDefaultProjectForFile(ts.server.toNormalizedPath(filePath), true);
        return project?.getLanguageService(true).getProgram();
    }

    function closeFiles(): void {
        for (const filename of openFiles) {
            service.closeClientFile(filename);
        }
        openFiles.clear();
    }

    return {
        prepare(filenames) {
            for (const filename of filenames) {
                openFiles.add(filename);
                service.openClientFile(filename, host.system.readFile(filename), undefined, host.root);
                openProgram(filename)?.getTypeChecker();
            }
            closeFiles();
        },
        open(request, lookup) {
            const hasDefaultProject = allowsDefaultProject(path.relative(host.root, request.filePath), lookup);
            configureExtensions(request.extraFileExtensions);
            if (hasDefaultProject) {
                configureDefaultProject(path.resolve(host.root, lookup.defaultProject));
            }
            openFile(request, hasDefaultProject);
            const program = openProgram(request.filePath);
            return program === undefined ? [] : [ program ];
        },
        close: closeFiles
    };
}
