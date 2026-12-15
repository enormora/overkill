import type { Diagnostic } from 'typescript-compiler/async';
import { attributeCallDiagnostics, type AttributedCallDiagnostics } from './call-diagnostics.ts';
import { isDiagnosticInScope, type DiagnosticScope } from './diagnostic-scope.ts';
import type { FrozenProject } from './frozen-project.ts';
import type { NativeSite } from './original-assertions.ts';

function projectDiagnostic(diagnostic: Diagnostic): string {
    const position = diagnostic.startPosition;
    if (position === undefined) {
        return `${diagnostic.fileName ?? 'project'}: TS${diagnostic.code}: ${diagnostic.text}`;
    }
    const line = position.line + 1;
    const column = position.character + 1;
    return `${diagnostic.fileName}:${line}:${column}: TS${diagnostic.code}: ${diagnostic.text}`;
}

function requireCleanProject(diagnostics: readonly Diagnostic[]): void {
    if (diagnostics.length > 0) {
        throw new Error(diagnostics.map(projectDiagnostic).join('\n'), { cause: diagnostics });
    }
}

function retainSourceDiagnostics(scope: DiagnosticScope, diagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
    return diagnostics.filter(function inScope(diagnostic) {
        return isDiagnosticInScope(scope, diagnostic.fileName, diagnostic.pos);
    });
}

async function structuralDiagnostics(
    program: Readonly<FrozenProject['program']>,
    scope: DiagnosticScope,
    signal: AbortSignal
): Promise<readonly Diagnostic[]> {
    const diagnostics: Diagnostic[] = [];
    for (
        const read of [
            program.getConfigFileParsingDiagnostics,
            program.getGlobalDiagnostics,
            program.getProgramDiagnostics
        ]
    ) {
        signal.throwIfAborted();
        diagnostics.push(...await read.call(program));
    }
    signal.throwIfAborted();
    const files = scope === null ? undefined : Array.from(scope.keys());
    const syntax = await program.getSyntacticDiagnostics(files);
    return [ ...diagnostics, ...retainSourceDiagnostics(scope, syntax) ];
}

export async function projectDiagnostics(
    project: FrozenProject,
    scope: DiagnosticScope,
    signal: AbortSignal,
    probes: readonly NativeSite[]
): Promise<AttributedCallDiagnostics> {
    if (probes.length > 0 && project.project.options.noCheck === true) {
        throw new Error('Call assertions require semantic diagnostics. Disable noCheck in the type-test project.');
    }
    const { program } = project;
    const diagnostics = await structuralDiagnostics(program, scope, signal);
    const files = scope === null ? undefined : Array.from(scope.keys());
    signal.throwIfAborted();
    const semantic = await program.getSemanticDiagnostics(files);
    const { attributed, remaining } = attributeCallDiagnostics(project.compiler.syntax, probes, semantic);
    requireCleanProject([ ...diagnostics, ...retainSourceDiagnostics(scope, remaining) ]);
    return attributed;
}
