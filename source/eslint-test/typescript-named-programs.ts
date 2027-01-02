import path from 'node:path';
import ts from 'typescript';
import type { NamedLookup, ProgramRequest, ProgramSource } from './typescript-config-project.ts';
import { extraScriptKind, readTypeScriptConfig } from './typescript-config-file.ts';
import type { TypeScriptProjectHost } from './typescript-project-host.ts';

export function createNamedPrograms(host: TypeScriptProjectHost): ProgramSource<NamedLookup> {
    const registry = ts.createDocumentRegistry(true, host.root);
    const services = new Map<string, ts.LanguageService>();
    const configs = new Map<string, Readonly<ts.ParsedCommandLine>>();
    let current: ProgramRequest | null = null;

    function readText(filename: string): string | undefined {
        return current?.filePath === filename ? current.code : host.system.readFile(filename);
    }
    function readConfig(configPath: string): Readonly<ts.ParsedCommandLine> {
        const config = configs.get(configPath) ??
            readTypeScriptConfig(host, configPath, current?.extraFileExtensions ?? []);
        configs.set(configPath, config);
        return config;
    }
    function createService(configPath: string): ts.LanguageService {
        return ts.createLanguageService({
            fileExists: host.system.fileExists,
            directoryExists: host.system.directoryExists,
            getDirectories: host.system.getDirectories,
            readDirectory: host.system.readDirectory,
            getCurrentDirectory: host.system.getCurrentDirectory,
            realpath(filename) {
                return host.system.realpath?.(filename) ?? filename;
            },
            readFile: readText,
            useCaseSensitiveFileNames() {
                return true;
            },
            getCompilationSettings() {
                return { ...readConfig(configPath).options, allowNonTsExtensions: true };
            },
            getScriptFileNames() {
                return readConfig(configPath).fileNames;
            },
            getProjectReferences() {
                return readConfig(configPath).projectReferences;
            },
            getScriptVersion(filename) {
                return readText(filename) ?? '';
            },
            getScriptSnapshot(filename) {
                const text = readText(filename);
                return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
            },
            getScriptKind(filename) {
                const kind = current?.filePath === filename ? extraScriptKind(current) : undefined;
                return kind ?? ts.ScriptKind.Unknown;
            },
            getDefaultLibFileName(options) {
                const libraries = path.dirname(host.system.getExecutingFilePath());
                return path.join(libraries, ts.getDefaultLibFileName(options));
            }
        }, registry);
    }

    return {
        open(request, lookup) {
            current = request;
            return lookup.configPaths.flatMap(function openConfig(configPath) {
                const service = services.get(configPath) ?? createService(configPath);
                services.set(configPath, service);
                return service.getProgram() ?? [];
            });
        },
        close() {
            current = null;
            configs.clear();
        }
    };
}
