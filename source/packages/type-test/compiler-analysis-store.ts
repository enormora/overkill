import { hash } from 'node:crypto';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { z } from 'zod/v4';
import { parseAdapterFacts, snapshotAdapterInputs } from '../../config/adapter-facts.ts';
import { withRunnerInfrastructure } from '../../execution-ownership.ts';
import { createNodeFileStore, type FileStore } from '../../file-store.ts';
import { privateCacheDirectory } from '../../private-cache-directory.ts';
import type { CheckerExecution } from './checker-plan.ts';
import { frozenInputsSchema } from './frozen-inputs.ts';

const compilerFiles = z.array(z.strictObject({ path: z.string(), fingerprint: z.string() }));
const resolutionsSchema = z.array(z.strictObject({ path: z.string(), target: z.string().nullable() }));
const compilerManifest = z.object({
    version: z.string(),
    packageUrl: z.string(),
    files: compilerFiles,
    resolutions: resolutionsSchema
});
const projectEvidence = z.object({
    projectConfigPath: z.string(),
    projectFingerprint: z.string(),
    inputs: frozenInputsSchema,
    sources: compilerFiles
});
type AnalysisPhaseFacts = Readonly<Record<string, CheckerExecution['facts']>>;
const analysisPhaseFacts = z.custom<AnalysisPhaseFacts>(function isFactsRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
});
const compilersSchema = z.tuple([ z.looseObject({ inputs: z.unknown() }) ]);
const phaseSchema = z.looseObject({ compilers: compilersSchema });
const evidenceSchema = z.strictObject({
    key: z.string(),
    work: z.array(z.string()),
    preparation: phaseSchema,
    collection: phaseSchema,
    execution: phaseSchema
});
const maximumEncodedLength = 6_000_000;
const fingerprintLength = 64;

export type CompilerAnalysisEntry = {
    readonly key: string;
    readonly work: readonly string[];
    readonly preparation: CheckerExecution['facts'];
    readonly collection: CheckerExecution['facts'];
    readonly execution: CheckerExecution['facts'];
};
export type CompilerAnalysis = CompilerAnalysisEntry & {
    readonly collection: AnalysisPhaseFacts;
    readonly compiler: Readonly<z.output<typeof compilerManifest>>;
    readonly project: Readonly<z.output<typeof projectEvidence>>;
};

async function analysisPath(projectRoot: string, projectConfigPath: string): Promise<string | null> {
    const directory = await privateCacheDirectory('overkill-type-test-analysis');
    return directory === null
        ? null
        : join(directory, hash('sha256', JSON.stringify([ projectRoot, projectConfigPath ])));
}

export async function compilerAnalysisPath(projectRoot: string, projectConfigPath: string): Promise<string | null> {
    try {
        return await analysisPath(projectRoot, projectConfigPath);
    } catch {
        return null;
    }
}

function readEntry(contents: string): z.output<typeof evidenceSchema> | null {
    if (contents.length > maximumEncodedLength) {
        return null;
    }
    const fingerprint = contents.slice(0, fingerprintLength);
    const encoded = contents.slice(fingerprintLength);
    const data = Buffer.from(encoded, 'base64');
    return hash('sha256', data) === fingerprint ? evidenceSchema.parse(deserialize(data)) : null;
}

type SnapshotInputs = (inputs: unknown) => CheckerExecution['facts'];

function snapshotSharedInputs(): SnapshotInputs {
    const observed = new Map<unknown, CheckerExecution['facts']>();
    return function retainInputs(input) {
        const facts = observed.get(input) ?? snapshotAdapterInputs(input);
        observed.set(input, facts);
        return facts;
    };
}

type RestoredPhase = {
    readonly facts: AnalysisPhaseFacts;
    readonly compilerFacts: CheckerExecution['facts'];
};

function restorePhase(phase: Readonly<z.output<typeof phaseSchema>>, snapshotInputs: SnapshotInputs): RestoredPhase {
    const [ compiler ] = phase.compilers;
    const inputs = snapshotInputs(compiler.inputs);
    const compilerFacts = parseAdapterFacts({ ...compiler, inputs });
    const facts = analysisPhaseFacts.parse(parseAdapterFacts({ ...phase, compilers: [ compilerFacts ] }));
    return { facts, compilerFacts };
}

function decodeAnalysis(contents: string, key: string): CompilerAnalysis | null {
    const entry = readEntry(contents);
    if (entry?.key !== key) {
        return null;
    }
    const snapshotInputs = snapshotSharedInputs();
    const execution = restorePhase(entry.execution, snapshotInputs);
    return {
        key: entry.key,
        work: entry.work,
        preparation: restorePhase(entry.preparation, snapshotInputs).facts,
        collection: restorePhase(entry.collection, snapshotInputs).facts,
        execution: execution.facts,
        compiler: compilerManifest.parse(entry.preparation.compilers[0]),
        project: projectEvidence.parse(execution.compilerFacts)
    };
}

export type CompilerAnalysisStore = {
    readonly readCompilerAnalysis: (path: string, key: string) => Promise<CompilerAnalysis | null>;
    readonly saveCompilerAnalysis: (path: string, entry: CompilerAnalysisEntry) => Promise<void>;
};

export function createCompilerAnalysisStore(files: Pick<FileStore, 'read' | 'write'>): CompilerAnalysisStore {
    async function readAnalysis(path: string, key: string): Promise<CompilerAnalysis | null> {
        const contents = await files.read(path);
        return contents === null ? null : decodeAnalysis(contents, key);
    }

    async function writeAnalysis(path: string, entry: CompilerAnalysisEntry): Promise<void> {
        const data = serialize(entry);
        const contents = hash('sha256', data) + data.toString('base64');
        if (contents.length <= maximumEncodedLength) {
            await withRunnerInfrastructure(async function store() {
                await files.write(path, contents);
            });
        }
    }

    return {
        async readCompilerAnalysis(path, key) {
            try {
                return await readAnalysis(path, key);
            } catch {
                return null;
            }
        },
        async saveCompilerAnalysis(path, entry) {
            try {
                await writeAnalysis(path, entry);
            } catch {}
        }
    };
}

export const { readCompilerAnalysis, saveCompilerAnalysis } = createCompilerAnalysisStore(createNodeFileStore());
