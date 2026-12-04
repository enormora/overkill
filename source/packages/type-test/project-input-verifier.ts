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

function verifyObservedInputs(
    inputs: FrozenInputs,
    signal: AbortSignal,
    readFingerprint: typeof readCompilerFileFingerprint,
    resolveRealPath: RealPathLookup
): ReadonlyMap<string, string> {
    const verifiedFiles = new Map<string, string>();
    const current = {
        files(path: string) {
            const fingerprint = readFingerprint(path);
            if (fingerprint !== null) {
                verifiedFiles.set(path, fingerprint);
            }
            return fingerprint;
        },
        directories: compilerFileSystem.directoryExists,
        probes(path: string) {
            return verifiedFiles.has(path) || compilerFileSystem.fileExists(path);
        },
        directoryEntries: compilerFileSystem.accessibleEntries,
        stats(path: string) {
            return readStatObservation(compilerFileSystem.stat(path));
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

export function verifyProjectInputs(inputs: FrozenInputs, signal: AbortSignal): ReadonlyMap<string, string> {
    return verifyObservedInputs(inputs, signal, readCompilerFileFingerprint, planObservedRealPaths(inputs)());
}

export function createProjectInputVerifier(inputs: FrozenInputs): (signal: AbortSignal) => ReadonlyMap<string, string> {
    const readFingerprint = createCompilerFileFingerprinter();
    const beginRealPathLookup = planObservedRealPaths(inputs);
    return function verifyProject(signal) {
        return verifyObservedInputs(inputs, signal, readFingerprint, beginRealPathLookup());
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

export async function verifyProjectEvidenceWith(
    evidence: ProjectInputEvidence,
    signal: AbortSignal,
    verify: VerifyFrozenInputs
): Promise<void> {
    const { projectConfigPath, projectFingerprint, sources } = evidence;
    signal.throwIfAborted();
    if (await readSourceFingerprint(projectConfigPath) !== projectFingerprint) {
        throw new Error('Type-test project configuration changed after collection.');
    }
    const verifiedFiles = await verify(signal);
    for (const source of sources) {
        signal.throwIfAborted();
        const { path, fingerprint: expected } = source;
        if (verifiedFiles.get(path) !== expected && await readSourceFingerprint(path) !== expected) {
            throw new Error(`Type-test source changed after collection: ${path}`);
        }
    }
}

export async function verifyProjectEvidence(evidence: ProjectInputEvidence, signal: AbortSignal): Promise<void> {
    await verifyProjectEvidenceWith(evidence, signal, function verifyInputs(verifySignal) {
        return verifyProjectInputs(evidence.readInputs(), verifySignal);
    });
}
