import { isDeepStrictEqual } from 'node:util';
import type { CompilerAnalysis } from './compiler-analysis-store.ts';
import { withVerifiedCompiler } from './frozen-project.ts';
import { resolveCompilerEvidence, type InstalledCompilerEvidence } from './installed-compiler.ts';
import type { CompilerSelection } from './profile-settings.ts';
import { verifyProjectEvidenceWith } from './project-input-verifier.ts';
import type { FrozenInputs } from './frozen-inputs.ts';
import { openProjectVerification, type ProjectVerification } from './project-verification-worker.ts';

type Candidate = {
    readonly analysis: CompilerAnalysis;
    readonly compilerSelection: CompilerSelection;
    readonly projectRoot: string;
    readonly signal: AbortSignal;
};
export type CachedCompilerProject = {
    readonly analysis: CompilerAnalysis;
    readonly compiler: InstalledCompilerEvidence;
    readonly verification: ProjectVerification;
    readonly close: () => Promise<void>;
};

async function verifyCachedInputs(
    project: CompilerAnalysis['project'],
    verification: ProjectVerification,
    signal: AbortSignal
): Promise<void> {
    await verifyProjectEvidenceWith(
        {
            ...project,
            readInputs() {
                return project.inputs;
            }
        },
        signal,
        verification.verify
    );
}

export type CachedProjectRuntime = {
    readonly open: (inputs: FrozenInputs) => Promise<ProjectVerification>;
    readonly resolve: typeof resolveCompilerEvidence;
    readonly verify: typeof verifyCachedInputs;
};

async function resolveVerifiedCompiler(
    input: Candidate,
    verification: ProjectVerification,
    runtime: CachedProjectRuntime
): Promise<InstalledCompilerEvidence | null> {
    const { analysis, compilerSelection, projectRoot, signal } = input;
    const [ compiler, verified ] = await Promise.allSettled([
        runtime.resolve(projectRoot, compilerSelection, signal),
        runtime.verify(analysis.project, verification, signal)
    ]);
    if (compiler.status === 'rejected') {
        throw compiler.reason;
    }
    if (!isDeepStrictEqual(compiler.value, analysis.compiler)) {
        return null;
    }
    if (verified.status === 'rejected') {
        throw verified.reason;
    }
    return compiler.value;
}

export async function restoreCachedCompilerProjectUsing(
    input: Candidate,
    runtime: CachedProjectRuntime
): Promise<CachedCompilerProject | null> {
    await using ownership = new AsyncDisposableStack();
    const verification = await runtime.open(input.analysis.project.inputs);
    ownership.defer(verification.close);
    const compiler = await resolveVerifiedCompiler(input, verification, runtime);
    if (compiler === null) {
        return null;
    }
    const lifetime = ownership.move();
    return {
        analysis: input.analysis,
        compiler,
        verification,
        async close() {
            await lifetime.disposeAsync();
        }
    };
}

const cachedProjectRuntime: CachedProjectRuntime = {
    open: openProjectVerification,
    resolve: resolveCompilerEvidence,
    verify: verifyCachedInputs
};

export async function restoreCachedCompilerProject(input: Candidate): Promise<CachedCompilerProject | null> {
    return await restoreCachedCompilerProjectUsing(input, cachedProjectRuntime);
}

export async function verifyCachedCompilerProject(project: CachedCompilerProject, signal: AbortSignal): Promise<void> {
    await withVerifiedCompiler(project.compiler, signal, async function verifyObservations() {
        await verifyCachedInputs(project.analysis.project, project.verification, signal);
    });
}
