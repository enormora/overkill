import { copyFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createProjectStoreAccess, type ProjectStoreAccess } from '../../run/project-store.ts';
import type { SerializedValue } from '../engine/engine.entry-point.ts';
import { createNodeFileStore } from '../../file-store.ts';
import type { FrozenMicrotestPolicy } from '../../run/run-types.ts';
import type { RunRecordHeader } from '../../run-record-header.ts';
import type { SerializedRunDiagnostics } from '../../run/run-record-result.ts';
import { runtimeStatePath } from '../../config/types.ts';
import type { OverkillRunnerOptions } from './runner-settings-schema.ts';

export type MutationDiagnosticContext = {
    readonly mode: OverkillRunnerOptions['artifactPersistence'];
    readonly directory: string;
    readonly projectStore?: ProjectStoreAccess | undefined;
    readonly root: string;
    readonly campaign: string;
    readonly seed: string;
    readonly profile: string;
};
export type MutationDiagnosticExecution = { readonly kind: 'dry'; } | {
    readonly kind: 'mutant';
    readonly mutant: string;
};
export type MutationDiagnosticDocument = RunRecordHeader<'mutation'> & {
    readonly campaign: string;
    readonly invocation: string;
    readonly seed: string;
    readonly profile: string;
    readonly execution: MutationDiagnosticExecution;
    readonly diagnostics: SerializedRunDiagnostics;
    readonly failure: SerializedValue | null;
};
type DiagnosticInitialization = {
    readonly originalRoot: string;
    readonly root: string;
    readonly settings: OverkillRunnerOptions;
    readonly policy: FrozenMicrotestPolicy;
    readonly campaign: string;
};
type DiagnosticArtifact = SerializedRunDiagnostics['artifacts'][number];
const jsonIndentation = 2;

export function createMutationDiagnosticContext(input: DiagnosticInitialization): MutationDiagnosticContext {
    return {
        mode: input.settings.artifactPersistence,
        directory: path.resolve(input.originalRoot, runtimeStatePath(input.policy.runtimeStateDir), 'mutation'),
        projectStore: createProjectStoreAccess(input.originalRoot, { runtimeStateDir: input.policy.runtimeStateDir }),
        root: input.root,
        campaign: input.campaign,
        seed: input.settings.seed,
        profile: input.policy.request.profile
    };
}
function isRuntimeAttachment(
    artifact: DiagnosticArtifact
): artifact is Extract<DiagnosticArtifact, { readonly payload: { readonly kind: 'runtime-attachment'; }; }> {
    return artifact.payload.kind === 'runtime-attachment';
}
export type MutationDiagnosticStorageRuntime = {
    readonly size: (file: string) => Promise<number>;
    readonly createDirectory: (directory: string) => Promise<void>;
    readonly copy: (source: string, destination: string) => Promise<void>;
    readonly write: (file: string, content: string) => Promise<void>;
};
export function createMutationDiagnosticStorage(
    runtime: MutationDiagnosticStorageRuntime
): (context: MutationDiagnosticContext, document: MutationDiagnosticDocument) => Promise<void> {
    async function assertArtifactSize(file: string, bytes: number): Promise<void> {
        const size = await runtime.size(file);
        if (size !== bytes) {
            throw new Error('Diagnostic attachment size differs from its delivered metadata.');
        }
    }
    async function retainArtifactFile(
        root: string,
        directory: string,
        artifact: DiagnosticArtifact,
        index: number
    ): Promise<DiagnosticArtifact> {
        if (!isRuntimeAttachment(artifact) || artifact.payload.content.kind !== 'file') {
            return artifact;
        }
        const { content } = artifact.payload;
        const source = path.resolve(root, content.path);
        const destination = path.join(directory, 'files', `${index}.bin`);
        await assertArtifactSize(source, content.byteLength);
        await runtime.createDirectory(path.dirname(destination));
        await runtime.copy(source, destination);
        await assertArtifactSize(destination, content.byteLength);
        return {
            ...artifact,
            payload: { ...artifact.payload, content: { ...content, path: `files/${index}.bin` } }
        };
    }
    return async function writeMutationDiagnostics(
        context: MutationDiagnosticContext,
        document: MutationDiagnosticDocument
    ): Promise<void> {
        const root = context.projectStore === undefined
            ? context.directory
            : path.join(await context.projectStore.writeDirectory(), 'mutation');
        const directory = path.join(root, context.campaign, document.id);
        const artifacts: DiagnosticArtifact[] = [];
        for (const [ index, artifact ] of document.diagnostics.artifacts.entries()) {
            artifacts.push(await retainArtifactFile(context.root, directory, artifact, index));
        }
        const content = { ...document, diagnostics: { ...document.diagnostics, artifacts } };
        await runtime.write(
            path.join(directory, 'diagnostics.json'),
            `${JSON.stringify(content, null, jsonIndentation)}\n`
        );
    };
}
export const writeMutationDiagnostics = createMutationDiagnosticStorage({
    async size(file) {
        const information = await stat(file);
        return information.size;
    },
    async createDirectory(directory) {
        await mkdir(directory, { recursive: true });
    },
    copy: copyFile,
    write: createNodeFileStore().write
});
