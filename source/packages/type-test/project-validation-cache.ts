import { join } from 'node:path';
import { z } from 'zod/v4';
import { withRunnerInfrastructure } from '../../execution-ownership.ts';
import { createNodeFileStore } from '../../file-store.ts';
import { privateCacheDirectory } from '../../private-cache-directory.ts';
import { originalProjectFacts, type FrozenProject } from './frozen-project.ts';
import {
    additionalProjectInputs,
    frozenInputsSchema,
    type FrozenInputs
} from './frozen-inputs.ts';
import { sourceFingerprint } from './compiler-file-system.ts';
import { verifyProjectInputs } from './project-input-verifier.ts';
import type { DiagnosticScope } from './diagnostic-scope.ts';

export type RememberProjectValidation = (save: () => Promise<void>) => void;
type ProjectValidation = { readonly project: FrozenProject; readonly scope: DiagnosticScope; };

const files = createNodeFileStore();
const cacheFormatVersion = 4;
const validationSchema = z.strictObject({ key: z.string(), inputs: frozenInputsSchema.nullable() });

function projectValidationKey(project: FrozenProject, scope: DiagnosticScope, inputs: FrozenInputs): string {
    return sourceFingerprint(JSON.stringify([
        cacheFormatVersion,
        project.compiler.version,
        project.compiler.files,
        project.compiler.resolutions,
        project.projectConfigPath,
        project.projectFingerprint,
        originalProjectFacts(project),
        scope === null ? null : Array.from(scope),
        inputs
    ]));
}

type ValidationEntry = { readonly path: string; readonly key: string; };

async function validationDirectory(): Promise<string | null> {
    try {
        return await privateCacheDirectory('overkill-type-test-validation');
    } catch {
        return null;
    }
}

async function validationEntry(
    validation: ProjectValidation,
    inputs: FrozenInputs
): Promise<ValidationEntry | null> {
    const { project, scope } = validation;
    const directory = await validationDirectory();
    if (directory === null) {
        return null;
    }
    const slot = sourceFingerprint(JSON.stringify([ project.projectConfigPath, project.compiler.packageUrl ]));
    return { path: join(directory, slot), key: projectValidationKey(project, scope, inputs) };
}

function parseValidation(contents: string | null): z.output<typeof validationSchema> | null {
    return contents === null ? null : validationSchema.parse(JSON.parse(contents));
}

async function readValidation(path: string): Promise<z.output<typeof validationSchema> | null> {
    try {
        return parseValidation(await files.read(path));
    } catch {
        return null;
    }
}

function validationInputsMatch(inputs: FrozenInputs, signal: AbortSignal): boolean {
    try {
        verifyProjectInputs(inputs, signal);
        return true;
    } catch {
        signal.throwIfAborted();
        return false;
    }
}

async function restoreValidation(
    entry: ValidationEntry,
    project: FrozenProject,
    signal: AbortSignal
): Promise<boolean> {
    const stored = await readValidation(entry.path);
    signal.throwIfAborted();
    if (stored?.key !== entry.key) {
        return false;
    }
    if (stored.inputs === null) {
        return true;
    }
    if (!validationInputsMatch(stored.inputs, signal)) {
        return false;
    }
    project.observation.retain(stored.inputs);
    return true;
}

async function saveValidation(entry: ValidationEntry, inputs: FrozenInputs | null): Promise<void> {
    try {
        await withRunnerInfrastructure(async function writeValidation() {
            await files.write(entry.path, JSON.stringify({ key: entry.key, inputs }));
        });
    } catch {}
}

export async function validateCompilerProject(
    validation: ProjectValidation,
    signal: AbortSignal,
    validate: () => Promise<void>,
    remember: RememberProjectValidation
): Promise<void> {
    signal.throwIfAborted();
    const before = validation.project.observation.snapshot();
    const entry = await validationEntry(validation, before);
    if (entry !== null && await restoreValidation(entry, validation.project, signal)) {
        return;
    }
    signal.throwIfAborted();
    await validate();
    if (entry !== null) {
        const inputs = additionalProjectInputs(before, validation.project.observation.snapshot());
        remember(async function persist() {
            await saveValidation(entry, inputs);
        });
    }
}
