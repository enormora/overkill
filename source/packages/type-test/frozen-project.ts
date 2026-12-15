import { setTimeout as yieldToTimers } from 'node:timers/promises';
import { resolve } from 'node:path';
import type { API, Project, ParsedCommandLine } from 'typescript-beta/async';
import {
    closeCompilerConnection,
    createCompilerLifetime,
    runCompilerOperation
} from './compiler-lifetime.ts';
import { openCompiler } from './compiler-process.entry-point.ts';
import type { CompilerSelection } from './profile-settings.ts';
import {
    resolveInstalledCompiler,
    verifyInstalledCompiler,
    type InstalledCompiler,
    type InstalledCompilerEvidence
} from './installed-compiler.ts';
import {
    frozenInputFacts,
    observeProjectInputs,
    type FrozenInputs,
    type ProjectInputObservation
} from './frozen-inputs.ts';
import {
    createProjectInputVerifier,
    readSourceFingerprint,
    verifyProjectEvidenceWith,
    type ProjectInputEvidence
} from './project-input-verifier.ts';
import type { SourceAnalysis, TypeAnalysis } from './source-analysis-port.ts';

type CapturedProject = {
    readonly compiler: InstalledCompiler;
    readonly checker: Project['checker'];
    readonly projectConfigPath: string;
    readonly project: ParsedCommandLine;
    readonly program: Project['program'];
    readonly sourceProgram: SourceAnalysis['program'];
    readonly inputs: FrozenInputs;
    readonly inputFacts: () => ReturnType<typeof frozenInputFacts>;
    readonly observation: ProjectInputObservation;
    readonly projectFingerprint: string;
};

export type FrozenProject = CapturedProject & {
    readonly verifyInputs: ReturnType<typeof createProjectInputVerifier>;
    readonly projectRoot: string;
    readonly execute: <Value>(signal: AbortSignal, operation: () => Promise<Value>) => Promise<Value>;
    readonly ownership: AsyncDisposableStack;
};
type ProjectSession = {
    readonly compiler: InstalledCompiler;
    readonly api: API;
    readonly projectConfigPath: string;
    readonly observation: ProjectInputObservation;
    readonly signal: AbortSignal;
};
export async function checkCompilerCancellation(signal: AbortSignal): Promise<void> {
    await yieldToTimers(0);
    signal.throwIfAborted();
}

function assertParsedProject(input: ProjectSession, project: ParsedCommandLine): void {
    if (project.errors.length > 0) {
        throw new Error(`Cannot parse original project: ${input.projectConfigPath}`, { cause: project.errors });
    }
}

async function openConfiguredProject(input: ProjectSession): Promise<Project> {
    const snapshot = await input.api.createSnapshot({ openProjects: [ input.projectConfigPath ] });
    const project = snapshot.getConfiguredProject(input.projectConfigPath);
    if (project === undefined) {
        assertParsedProject(input, await input.api.parseConfigFile(input.projectConfigPath));
        throw new Error('Original configured project is unavailable.');
    }
    assertParsedProject(input, project.parsedCommandLine);
    return project;
}

async function captureProject(input: ProjectSession): Promise<CapturedProject> {
    const { program, checker, parsedCommandLine } = await openConfiguredProject(input);
    input.signal.throwIfAborted();
    const paths = await program.getSourceFileNames();
    input.signal.throwIfAborted();
    const sourceFileNames = Promise.resolve(paths);
    input.observation.captureRealPaths(paths, input.signal);
    return {
        compiler: input.compiler,
        program,
        checker,
        projectConfigPath: input.projectConfigPath,
        project: parsedCommandLine,
        sourceProgram: {
            getSourceFile: program.getSourceFile.bind(program),
            async getSourceFileNames() {
                return sourceFileNames;
            }
        },
        observation: input.observation,
        inputs: input.observation.snapshot(),
        inputFacts() {
            return frozenInputFacts(input.observation.snapshot());
        },
        projectFingerprint: await readSourceFingerprint(input.projectConfigPath)
    };
}

export async function loadProject(
    projectPath: string,
    selection: CompilerSelection,
    projectRoot: string,
    signal: AbortSignal
): Promise<FrozenProject> {
    signal.throwIfAborted();
    const compiler = await resolveInstalledCompiler(projectRoot, selection, signal);
    await using ownership = new AsyncDisposableStack();
    const observation = observeProjectInputs();
    const verifyInputs = createProjectInputVerifier(observation.snapshot);
    const lifetime = ownership.use(createCompilerLifetime());
    const api = openCompiler(compiler, projectRoot, observation);
    ownership.defer(async function releaseCompiler() {
        await closeCompilerConnection(lifetime, api.close.bind(api));
    });
    const project = await runCompilerOperation(lifetime, signal, async function capture() {
        const captured = await captureProject({
            compiler,
            api,
            observation,
            signal,
            projectConfigPath: resolve(projectRoot, projectPath)
        });
        verifyInputs(signal);
        return captured;
    });
    return {
        ...project,
        projectRoot,
        verifyInputs,
        ownership: ownership.move(),
        async execute(operationSignal, operation) {
            return await runCompilerOperation(lifetime, operationSignal, operation);
        }
    };
}

export function originalProjectFacts(project: FrozenProject): unknown {
    const configuration = JSON.stringify({
        options: project.project.options,
        files: project.project.fileNames,
        references: project.project.projectReferences ?? []
    });
    return JSON.parse(configuration);
}

export function typeAnalysis(project: FrozenProject, signal: AbortSignal): TypeAnalysis {
    return { signal, program: project.program, compiler: project.compiler.syntax, checker: project.checker };
}

export async function disposeProject(project: FrozenProject): Promise<void> {
    await project.ownership.disposeAsync();
}

async function verifyProjectSources(
    project: FrozenProject,
    sources: ProjectInputEvidence['sources'],
    signal: AbortSignal
): Promise<void> {
    await verifyProjectEvidenceWith(
        {
            projectConfigPath: project.projectConfigPath,
            projectFingerprint: project.projectFingerprint,
            sources
        },
        signal,
        project.verifyInputs
    );
}

export async function withVerifiedCompiler<Value>(
    compiler: InstalledCompilerEvidence,
    signal: AbortSignal,
    operation: () => Promise<Value>
): Promise<Value> {
    signal.throwIfAborted();
    const [ verified, result ] = await Promise.allSettled([
        verifyInstalledCompiler(compiler, signal),
        operation()
    ]);
    if (verified.status === 'rejected') {
        throw verified.reason;
    }
    if (result.status === 'rejected') {
        throw result.reason;
    }
    return result.value;
}

export async function verifyFrozenProject(
    project: FrozenProject,
    modules: ProjectInputEvidence['sources'],
    signal: AbortSignal
): Promise<void> {
    await withVerifiedCompiler(project.compiler, signal, async function verifySources() {
        await verifyProjectSources(project, modules, signal);
    });
}

export async function collectVerifiedProject<Value>(
    project: FrozenProject,
    signal: AbortSignal,
    collect: () => Promise<Value>
): Promise<Value> {
    return await withVerifiedCompiler(project.compiler, signal, async function collectAssertions() {
        await verifyProjectSources(project, [], signal);
        signal.throwIfAborted();
        return await collect();
    });
}
