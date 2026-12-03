import { resolve } from 'node:path';
import { createFileSystem, createFileSystemLayer, createFileSystemWithLib } from '@typescript/native/fs';
import type { API, Snapshot } from '@typescript/native/sync';
import type { SourceFile } from '@typescript/native/ast';

import { createTypeScriptCompiler } from './typescript-compiler.ts';

export type TypeScriptRuleProject = {
    readonly configPath: string;
    readonly files: Readonly<Record<string, string>>;
};

type ParsedFile = {
    readonly api: API;
    readonly configFileName: string;
    readonly project: NonNullable<ReturnType<Snapshot['getConfiguredProject']>>;
    readonly sourceFile: SourceFile;
};

export type TypeScriptProject = {
    readonly cwd: string;
    readonly openFile: (filePath: string, code: string) => ParsedFile;
    readonly close: () => void;
};

function resolveProjectFiles(cwd: string, project: TypeScriptRuleProject, configFileName: string): [string, string][] {
    const files = Object.entries(project.files).map(function resolveFile([ filename, text ]): [string, string] {
        return [ resolve(cwd, filename), text ];
    });
    if (
        files.every(function ([ filename ]) {
            return filename !== configFileName;
        })
    ) {
        throw new TypeError('The TypeScript rule project must contain its TSConfig.');
    }
    return files;
}

export function createTypeScriptProject(cwd: string, project: TypeScriptRuleProject | 'syntax'): TypeScriptProject {
    const configFileName = resolve(cwd, project === 'syntax' ? 'tsconfig.json' : project.configPath);
    const projectFiles = project === 'syntax' ? undefined : resolveProjectFiles(cwd, project, configFileName);
    let compiler: API | null = null;
    let snapshot: Snapshot | null = null;
    const snapshots: Snapshot[] = [];

    function trackSnapshot(opened: Snapshot): Snapshot {
        snapshots.push(opened);
        return opened;
    }

    function openSnapshot(api: API, filePath: string, code: string): Snapshot {
        if (projectFiles === undefined) {
            const config = JSON.stringify({ compilerOptions: { allowJs: true, noLib: true }, files: [ filePath ] });
            return trackSnapshot(api.createSnapshot({
                fileSystem: createFileSystem([ [ configFileName, config ], [ filePath, code ] ]),
                openProjects: [ configFileName ],
                ensurePrograms: true
            }));
        }
        snapshot = snapshot ?? trackSnapshot(api.createSnapshot({
            fileSystem: createFileSystemWithLib(projectFiles, { defaultLibraryPath: 'bundled:///libs' }),
            openProjects: [ configFileName ],
            ensurePrograms: true
        }));
        snapshot = trackSnapshot(snapshot.update({
            fileSystem: createFileSystemLayer([ [ filePath, code ] ]),
            ensurePrograms: true
        }));
        return snapshot;
    }

    function disposeSnapshots(): void {
        for (const opened of snapshots.toReversed()) {
            opened.dispose();
        }
    }

    return {
        cwd,
        openFile(filePath, code) {
            compiler = compiler ?? createTypeScriptCompiler(cwd);
            const opened = openSnapshot(compiler, filePath, code);
            const configured = opened.getConfiguredProject(configFileName);
            const sourceFile = configured?.program.getSourceFile(filePath);
            if (configured === undefined || sourceFile === undefined) {
                throw new Error(`The TypeScript rule project did not include ${filePath}.`);
            }
            return { api: compiler, configFileName, project: configured, sourceFile };
        },
        close() {
            try {
                disposeSnapshots();
            } finally {
                snapshots.length = 0;
                snapshot = null;
                const opened = compiler;
                compiler = null;
                opened?.close();
            }
        }
    };
}
