import { createReadStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import {
    createNodeStorageAdmission,
    createProjectStoreAccess,
    type StorageAdmission
} from '../run/project-store.entry-point.ts';
import type { SerializedValue } from '../engine/engine.entry-point.ts';
import type { HistoryPolicy } from '../../config/history-policy.ts';
import type { FrozenMicrotestPolicy } from '../../run/run-types.ts';
import type { RunRecordHeader } from '../../run-record-header.ts';
import type { SerializedRunDiagnostics } from '../../run/run-record-result.ts';
import type { OverkillRunnerOptions } from './runner-settings-schema.ts';

export type MutationDiagnosticContext = {
    readonly history: HistoryPolicy;
    readonly mode: OverkillRunnerOptions['artifactPersistence'];
    readonly resolveDirectory: () => Promise<string>;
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
    const store = createProjectStoreAccess(input.originalRoot, { runtimeStateDir: input.policy.runtimeStateDir });
    return {
        history: input.policy.history,
        mode: input.settings.artifactPersistence,
        async resolveDirectory() {
            return path.join(await store.writeDirectory(), 'mutation');
        },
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
    return async function publishMutationDiagnostics(
        context: MutationDiagnosticContext,
        document: MutationDiagnosticDocument
    ): Promise<void> {
        const root = await context.resolveDirectory();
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
async function copyMutationAttachment(
    storage: StorageAdmission,
    source: string,
    destination: string
): Promise<void> {
    for await (const chunk of createReadStream(source)) {
        if (!Buffer.isBuffer(chunk)) {
            throw new TypeError('Expected binary mutation attachment data.');
        }
        await storage.append(destination, chunk);
    }
}

export async function writeMutationDiagnostics(
    context: MutationDiagnosticContext,
    document: MutationDiagnosticDocument
): Promise<void> {
    const directory = await context.resolveDirectory();
    const storage = createNodeStorageAdmission(path.dirname(directory), context.history, document.id);
    const write = createMutationDiagnosticStorage({
        async size(file) {
            const information = await stat(file);
            return information.size;
        },
        async createDirectory(target) {
            await mkdir(target, { recursive: true });
        },
        async copy(source, destination) {
            await storage.create(destination, '');
            try {
                await copyMutationAttachment(storage, source, destination);
            } catch (error: unknown) {
                try {
                    await storage.remove(destination);
                } catch (cleanupError: unknown) {
                    throw new AggregateError([ error, cleanupError ], 'Mutation attachment copy and cleanup failed.', {
                        cause: cleanupError
                    });
                }
                throw error;
            }
        },
        write: storage.writeRequired
    });
    await write({
        ...context,
        async resolveDirectory() {
            return directory;
        }
    }, document);
}
