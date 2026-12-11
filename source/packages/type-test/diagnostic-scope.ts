import { findSourceMap } from 'node:module';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Diagnostic } from 'typescript-beta/async';
import type { TestPlan } from '../engine/engine.entry-point.ts';
import { compilerFileSystem } from './compiler-file-system.ts';
import type { FrozenProject } from './frozen-project.ts';
import type { AuthoredRange } from './original-assertions.ts';

type SourceRange = AuthoredRange['range'];
export type DiagnosticScope = ReadonlyMap<string, readonly SourceRange[] | null> | null;

function comparePaths(left: string, right: string): number {
    return left.localeCompare(right, 'en');
}

function compareRanges(left: SourceRange, right: SourceRange): number {
    return left.start === right.start ? left.end - right.end : left.start - right.start;
}

function originalModulePaths(file: string): readonly string[] {
    const url = pathToFileURL(file);
    const map = findSourceMap(file) ?? findSourceMap(url.href);
    const originals = (map?.payload.sources ?? []).flatMap(function localSource(source) {
        if (isAbsolute(source)) {
            return source;
        }
        const original = new URL(source, url);
        return original.protocol === 'file:' ? fileURLToPath(original) : [];
    });
    return originals.length === 0 ? [ file ] : originals;
}

export function discoveredModulePaths(plan: TestPlan, projectRoot: string): readonly string[] | null {
    const modules = new Set<string>();
    for (const { id } of plan.discoveredCases) {
        if (id.file === null) {
            return null;
        }
        modules.add(resolve(projectRoot, id.file));
    }
    return Array.from(new Set(Array.from(modules).flatMap(originalModulePaths))).toSorted(comparePaths);
}

async function discoveredCompilerFiles(project: FrozenProject, modules: readonly string[]): Promise<readonly string[]> {
    const paths = await project.sourceProgram.getSourceFileNames();
    const names = new Set<string>(paths);
    const unresolved = modules.filter(function needsCanonicalPath(file) {
        return !names.has(file);
    });
    if (unresolved.length === 0) {
        return modules;
    }
    const canonicalNames = new Set(unresolved.map(compilerFileSystem.realpath));
    const realpath = compilerFileSystem.createRealPathLookup(paths);
    const requested = new Set(modules);
    return paths.filter(function isDiscoveredModule(file) {
        return requested.has(file) || canonicalNames.has(realpath(file));
    });
}

function distinctRanges(bodies: readonly AuthoredRange[]): readonly SourceRange[] {
    const ranges = new Map(bodies.map(function byRange({ range }) {
        return [ `${range.start}:${range.end}`, range ];
    }));
    return Array.from(ranges.values()).toSorted(compareRanges);
}

export async function collectDiagnosticScope(
    project: FrozenProject,
    modules: readonly string[] | null,
    bodies: readonly AuthoredRange[]
): Promise<DiagnosticScope> {
    if (modules === null) {
        return null;
    }
    const files = new Set(await discoveredCompilerFiles(project, modules));
    const rangesByFile = Map.groupBy(bodies, function authoredFile(body) {
        return body.path;
    });
    const paths = new Set([ ...files, ...rangesByFile.keys() ]);
    return new Map(
        Array.from(paths).toSorted(comparePaths).map(function fileScope(path) {
            return [ path, files.has(path) ? null : distinctRanges(rangesByFile.get(path) ?? []) ];
        })
    );
}

export function isDiagnosticInScope(scope: DiagnosticScope, diagnostic: Diagnostic): boolean {
    if (scope === null || diagnostic.fileName === undefined) {
        return true;
    }
    const ranges = scope.get(diagnostic.fileName);
    return ranges === null || ranges?.some(function touchesBody(range) {
        return range.start <= diagnostic.pos && diagnostic.pos < range.end;
    }) === true;
}
