import { isDeepStrictEqual } from 'node:util';
import {
    createRunResult,
    resolveSourceLocation,
    singleAttemptResult,
    workIdentityKey,
    type FamilyPreparationInput,
    type TestPlan
} from '../engine/engine.entry-point.ts';
import {
    restoreCachedCompilerProject,
    verifyCachedCompilerProject,
    type CachedCompilerProject
} from './cached-compiler-project.ts';
import type { CheckerExecution, CheckerPreparation, CollectedCheckerRun } from './checker-plan.ts';
import {
    compilerAnalysisPath,
    readCompilerAnalysis,
    saveCompilerAnalysis
} from './compiler-analysis-store.ts';
import { compilerAnalysisIdentity, compilerAnalysisKey } from './compiler-analysis-identity.ts';
import { hasCompilerModuleOverrides } from './compiler-process.entry-point.ts';
import { checkCompilerCancellation } from './frozen-project.ts';
import type { TypeTestSettings } from './profile-settings.ts';

const microsecondsPerMillisecond = 1000;

type CompilerPreparationInput = FamilyPreparationInput<TypeTestSettings>;
type PrepareCompilerPlan = (signal: AbortSignal) => Promise<CheckerPreparation>;
type AnalysisCache = {
    readonly path: string;
    readonly key: string;
    readonly identity: string;
};
function selectedWork(plan: TestPlan): readonly string[] {
    return plan.cases.map(function work(testCase) {
        return workIdentityKey(testCase.workId);
    });
}

async function cacheFor(input: CompilerPreparationInput, settings: TypeTestSettings): Promise<AnalysisCache | null> {
    if (settings.compiler.kind === 'matrix' || hasCompilerModuleOverrides()) {
        return null;
    }
    const [ path, identity ] = await Promise.all([
        compilerAnalysisPath(input.projectRoot, settings.projectConfigPath),
        compilerAnalysisIdentity()
    ]);
    if (path === null || identity === null) {
        return null;
    }
    return { path, key: compilerAnalysisKey(input, settings, identity), identity };
}

async function restoreVerifiedAnalysis(
    input: CompilerPreparationInput,
    settings: TypeTestSettings,
    cache: AnalysisCache
): Promise<CachedCompilerProject | null> {
    const analysis = await readCompilerAnalysis(cache.path, cache.key);
    if (analysis === null || settings.compiler.kind === 'matrix') {
        return null;
    }
    return await restoreCachedCompilerProject({
        analysis,
        compilerSelection: settings.compiler,
        projectRoot: input.projectRoot,
        signal: input.signal
    });
}

async function restoreCachedProject(
    input: CompilerPreparationInput,
    settings: TypeTestSettings,
    cache: AnalysisCache
): Promise<CachedCompilerProject | null> {
    try {
        return await restoreVerifiedAnalysis(input, settings, cache);
    } catch {
        input.signal.throwIfAborted();
        return null;
    }
}

function restoredCase(testCase: TestPlan['cases'][number]): CheckerExecution['result']['perTest'][number] {
    const [ first, ...locations ] = testCase.definitionLocations;
    return singleAttemptResult({
        id: testCase.id,
        workId: testCase.workId,
        definitionLocations: [ resolveSourceLocation(first), ...locations.map(resolveSourceLocation) ],
        outcome: { kind: 'pass' },
        verdict: 'pass',
        durationMicroseconds: 0
    }, { index: 0 });
}

function createRestoredRunResult(
    plan: TestPlan,
    cases: CheckerExecution['result']['perTest'],
    started: number
): CheckerExecution['result'] {
    const completed = performance.now();
    return createRunResult(plan, cases, [], {
        startedAtMicroseconds: started * microsecondsPerMillisecond,
        completedAtMicroseconds: completed * microsecondsPerMillisecond,
        testExecutionWallTimeMicroseconds: (completed - started) * microsecondsPerMillisecond,
        processUsage: null,
        planStatus: 'planned'
    });
}

function restoredCollection(project: CachedCompilerProject, plan: TestPlan): CollectedCheckerRun {
    const { analysis } = project;
    return {
        facts: analysis.collection,
        async execute(signal) {
            const started = performance.now();
            try {
                signal.throwIfAborted();
                const cases = plan.cases.map(restoredCase);
                await checkCompilerCancellation(signal);
                await verifyCachedCompilerProject(project, signal);
                signal.throwIfAborted();
                return {
                    facts: analysis.execution,
                    result: createRestoredRunResult(plan, cases, started)
                };
            } catch (error: unknown) {
                const { failedCompilerExecution } = await import('./compiler-plan.ts');
                return failedCompilerExecution({ plan, planning: analysis.collection, signal, error, started });
            }
        }
    };
}

function selectFreshCases(fresh: CheckerPreparation, selected: TestPlan): TestPlan {
    const casesByWork = new Map(fresh.testPlan.cases.map(function index(testCase) {
        return [ workIdentityKey(testCase.workId), testCase ];
    }));
    const [ first, ...remaining ] = selectedWork(selected).map(function select(key) {
        const testCase = casesByWork.get(key);
        if (testCase === undefined) {
            throw new Error('Compiler work changed after preparation.');
        }
        return testCase;
    });
    if (first === undefined) {
        throw new Error('Expected selected compiler work.');
    }
    return { ...fresh.testPlan, cases: [ first, ...remaining ] };
}

function restoredPreparation(
    input: CompilerPreparationInput,
    project: CachedCompilerProject,
    prepareFresh: PrepareCompilerPlan
): CheckerPreparation {
    const { analysis, compiler } = project;
    const testPlan = input.expandVariants([ {
        key: `typescript@${compiler.version}`,
        facts: { version: compiler.version }
    } ]);
    let fresh: Promise<CheckerPreparation> | null = null;
    return {
        testPlan,
        facts: analysis.preparation,
        async dispose() {
            const [ prepared ] = await Promise.allSettled([ fresh, project.close() ]);
            if (prepared.status === 'fulfilled') {
                await prepared.value?.dispose();
            }
        },
        async collect(plan, signal) {
            await verifyCachedCompilerProject(project, signal);
            if (isDeepStrictEqual(selectedWork(plan), analysis.work)) {
                return restoredCollection(project, plan);
            }
            fresh = fresh ?? prepareFresh(signal);
            const preparation = await fresh;
            if (!isDeepStrictEqual(preparation.facts, analysis.preparation)) {
                throw new Error('Compiler inputs changed after preparation.');
            }
            return await preparation.collect(selectFreshCases(preparation, plan), signal);
        }
    };
}

async function saveSuccessfulAnalysis(
    cache: AnalysisCache,
    plan: TestPlan,
    collected: Readonly<Pick<CheckerPreparation, 'facts'>> & { readonly collection: CollectedCheckerRun; },
    execution: CheckerExecution
): Promise<void> {
    const { result } = execution;
    if (
        result.status !== 'passed' || result.perTest.length !== plan.cases.length ||
        result.perTest.some(function didNotPass(testCase) {
            return testCase.verdict !== 'pass';
        })
    ) {
        return;
    }
    if (await compilerAnalysisIdentity() !== cache.identity) {
        return;
    }
    await saveCompilerAnalysis(cache.path, {
        key: cache.key,
        work: selectedWork(plan),
        preparation: collected.facts,
        collection: collected.collection.facts,
        execution: execution.facts
    });
}

function recordingPreparation(cache: AnalysisCache, preparation: CheckerPreparation): CheckerPreparation {
    return {
        ...preparation,
        async collect(plan, signal) {
            const collection = await preparation.collect(plan, signal);
            return {
                ...collection,
                async execute(checkSignal) {
                    const execution = await collection.execute(checkSignal);
                    checkSignal.throwIfAborted();
                    await saveSuccessfulAnalysis(cache, plan, { facts: preparation.facts, collection }, execution);
                    checkSignal.throwIfAborted();
                    return execution;
                }
            };
        }
    };
}

async function restorePreparation(
    input: CompilerPreparationInput,
    cached: CachedCompilerProject,
    prepareFresh: PrepareCompilerPlan
): Promise<CheckerPreparation> {
    try {
        return restoredPreparation(input, cached, prepareFresh);
    } catch (error: unknown) {
        await cached.close();
        throw error;
    }
}

export async function prepareWithCompilerAnalysis(
    input: CompilerPreparationInput,
    settings: TypeTestSettings,
    prepareFresh: PrepareCompilerPlan
): Promise<CheckerPreparation> {
    const cache = await cacheFor(input, settings);
    input.signal.throwIfAborted();
    if (cache === null) {
        return await prepareFresh(input.signal);
    }
    const cached = await restoreCachedProject(input, settings, cache);
    return cached === null
        ? recordingPreparation(cache, await prepareFresh(input.signal))
        : await restorePreparation(input, cached, prepareFresh);
}
