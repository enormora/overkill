import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import {
    compilerFileSystem,
    createCompilerFileFingerprinter,
    planRealPathLookups,
    readCompilerFileFingerprint,
    readStatObservation,
    sourceFingerprint,
    type RealPathLookup
} from './compiler-file-system.ts';
import type { FrozenInputs } from './frozen-inputs.ts';

const observedInputKinds = [ 'files', 'directories', 'probes', 'directoryEntries', 'stats', 'realPaths' ] as const;

export type ProjectInputAccess = {
    readonly directoryExists: typeof compilerFileSystem.directoryExists;
    readonly fileExists: typeof compilerFileSystem.fileExists;
    readonly accessibleEntries: typeof compilerFileSystem.accessibleEntries;
    readonly stat: typeof compilerFileSystem.stat;
    readonly readFingerprint: typeof readCompilerFileFingerprint;
};

export function verifyObservedInputs(
    inputs: FrozenInputs,
    signal: AbortSignal,
    access: ProjectInputAccess,
    resolveRealPath: RealPathLookup
): ReadonlyMap<string, string> {
    const verifiedFiles = new Map<string, string>();
    const current = {
        files(path: string) {
            const fingerprint = access.readFingerprint(path);
            if (fingerprint !== null) {
                verifiedFiles.set(path, fingerprint);
            }
            return fingerprint;
        },
        directories: access.directoryExists,
        probes(path: string) {
            return verifiedFiles.has(path) || access.fileExists(path);
        },
        directoryEntries: access.accessibleEntries,
        stats(path: string) {
            return readStatObservation(access.stat(path));
        },
        realPaths: resolveRealPath
    };
    for (const name of observedInputKinds) {
        const values = inputs[name];
        for (const observation of values) {
            signal.throwIfAborted();
            const value = current[name](observation.path);
            if (!Object.is(value, observation.value) && !isDeepStrictEqual(value, observation.value)) {
                throw new Error(`Type-test input changed after collection: ${observation.path}`);
            }
        }
    }
    return verifiedFiles;
}

function planObservedRealPaths(inputs: FrozenInputs): ReturnType<typeof planRealPathLookups> {
    return planRealPathLookups(inputs.realPaths.map(function observedPath(observation) {
        return observation.path;
    }));
}

const projectInputAccess: ProjectInputAccess = {
    ...compilerFileSystem,
    readFingerprint: readCompilerFileFingerprint
};

export function verifyProjectInputs(inputs: FrozenInputs, signal: AbortSignal): ReadonlyMap<string, string> {
    return verifyObservedInputs(inputs, signal, projectInputAccess, planObservedRealPaths(inputs)());
}

export function createProjectInputVerifier(inputs: FrozenInputs): (signal: AbortSignal) => ReadonlyMap<string, string> {
    const access = { ...projectInputAccess, readFingerprint: createCompilerFileFingerprinter() };
    const beginRealPathLookup = planObservedRealPaths(inputs);
    return function verifyProject(signal) {
        return verifyObservedInputs(inputs, signal, access, beginRealPathLookup());
    };
}

export async function readSourceFingerprint(path: string): Promise<string> {
    return sourceFingerprint(await readFile(path));
}

type AssertionSourceInput = { readonly path: string; readonly fingerprint: string; };

export type ProjectInputEvidence = {
    readonly projectConfigPath: string;
    readonly projectFingerprint: string;
    readonly sources: readonly AssertionSourceInput[];
    readonly readInputs: () => FrozenInputs;
};

type VerifyFrozenInputs = (signal: AbortSignal) => Promise<ReadonlyMap<string, string>> | ReadonlyMap<string, string>;

export async function verifyKnownProjectEvidence(
    evidence: ProjectInputEvidence,
    signal: AbortSignal,
    verify: VerifyFrozenInputs,
    readFingerprint: typeof readSourceFingerprint
): Promise<void> {
    const { projectConfigPath, projectFingerprint, sources } = evidence;
    signal.throwIfAborted();
    if (await readFingerprint(projectConfigPath) !== projectFingerprint) {
        throw new Error('Type-test project configuration changed after collection.');
    }
    const verifiedFiles = await verify(signal);
    for (const source of sources) {
        signal.throwIfAborted();
        const { path, fingerprint: expected } = source;
        if (verifiedFiles.get(path) !== expected && await readFingerprint(path) !== expected) {
            throw new Error(`Type-test source changed after collection: ${path}`);
        }
    }
}

export async function verifyProjectEvidenceWith(
    evidence: ProjectInputEvidence,
    signal: AbortSignal,
    verify: VerifyFrozenInputs
): Promise<void> {
    await verifyKnownProjectEvidence(evidence, signal, verify, readSourceFingerprint);
}

export async function verifyProjectEvidence(evidence: ProjectInputEvidence, signal: AbortSignal): Promise<void> {
    await verifyProjectEvidenceWith(evidence, signal, function verifyInputs(verifySignal) {
        return verifyProjectInputs(evidence.readInputs(), verifySignal);
    });
}
