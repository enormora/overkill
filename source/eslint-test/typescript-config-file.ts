import path from 'node:path';
import ts from 'typescript';
import type { ProgramRequest } from './typescript-config-project.ts';
import type { TypeScriptProjectHost } from './typescript-project-host.ts';

const emptyFileListCode = 18_002;
const noMatchingInputsCode = 18_003;

type SourceExtension = Pick<ProgramRequest, 'extraFileExtensions' | 'filePath' | 'jsx'>;

export function extraScriptKind(request: SourceExtension): ts.ScriptKind | undefined {
    if (!request.extraFileExtensions.includes(path.extname(request.filePath))) {
        return undefined;
    }
    return request.jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

export function describeFileExtensions(extensions: readonly string[]): ts.FileExtensionInfo[] {
    return extensions.map(function describeExtension(extension) {
        return { extension, isMixedContent: false, scriptKind: ts.ScriptKind.Deferred };
    });
}

function configError(configPath: string, diagnostic: Readonly<ts.Diagnostic>): TypeError {
    return new TypeError(`${configPath}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`);
}

function readConfigSource(host: TypeScriptProjectHost, configPath: string): unknown {
    if (!host.system.fileExists(configPath)) {
        throw new TypeError(`Name ${configPath} in the files or virtualFiles of loadTypeScriptProject(...).`);
    }
    const source = ts.readConfigFile(configPath, host.system.readFile);
    if (source.error !== undefined) {
        throw configError(configPath, source.error);
    }
    return source.config;
}

export function readTypeScriptConfig(
    host: TypeScriptProjectHost,
    configPath: string,
    extensions: readonly string[]
): Readonly<ts.ParsedCommandLine> {
    const parsed = ts.parseJsonConfigFileContent(
        readConfigSource(host, configPath),
        host.system,
        path.dirname(configPath),
        undefined,
        configPath,
        undefined,
        describeFileExtensions(extensions)
    );
    const problem = parsed.errors.find(function isConfigProblem({ code }) {
        return code !== emptyFileListCode && code !== noMatchingInputsCode;
    });
    if (problem !== undefined) {
        throw configError(configPath, problem);
    }
    return parsed;
}
