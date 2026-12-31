import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Type } from 'typescript-compiler/async';
import { disposeProject, loadProject, typeAnalysis, type FrozenProject } from '../packages/type-test/frozen-project.ts';
import type { TypeAnalysis } from '../packages/type-test/source-analysis-port.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import type { WorkspaceCleanup } from './test-workspace.ts';

installNodePlatform();

type OriginalProjectSource = {
    readonly directory: string;
    readonly relations: string;
    readonly cleanup: WorkspaceCleanup;
    readonly signal: AbortSignal;
};

type OriginalProject = {
    readonly analysis: TypeAnalysis;
    readonly program: FrozenProject['program'];
    readonly types: ReadonlyMap<string, Type>;
};

async function writeFixture(directory: string, relations: string): Promise<void> {
    const config = {
        compilerOptions: {
            strict: true,
            skipLibCheck: true,
            noEmit: true,
            target: 'ESNext',
            lib: [ 'ESNext' ],
            module: 'NodeNext',
            moduleResolution: 'NodeNext'
        },
        files: [ 'relations.ts' ]
    };
    await Promise.all([
        writeFile(join(directory, 'relations.ts'), relations),
        writeFile(join(directory, 'dependency.ts'), 'export type Value = { readonly value: string };'),
        writeFile(join(directory, 'tsconfig.json'), JSON.stringify(config))
    ]);
}

async function readOriginalTypes(project: FrozenProject, directory: string): Promise<ReadonlyMap<string, Type>> {
    const source = await project.program.getSourceFile(join(directory, 'relations.ts'));
    if (source === undefined) {
        throw new Error('Missing original fixture.');
    }
    const types = new Map<string, Type>();
    for (const statement of source.statements) {
        if (project.compiler.syntax.isTypeAliasDeclaration(statement)) {
            types.set(statement.name.text, await project.checker.getTypeFromTypeNode(statement.type));
        }
    }
    return types;
}

export async function openOriginalProject(source: OriginalProjectSource): Promise<OriginalProject> {
    const { directory, signal } = source;
    await writeFixture(directory, source.relations);
    const project = await loadProject(join(directory, 'tsconfig.json'), process.cwd(), signal);
    source.cleanup(async function disposeCompiler() {
        await disposeProject(project);
    });
    return {
        analysis: typeAnalysis(project, signal),
        program: project.program,
        types: await readOriginalTypes(project, directory)
    };
}
