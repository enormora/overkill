import { implementationDeclarations, implementationPlan } from '../engine/body-reference-plan.ts';
import { resolveSourceLocations } from '../assertion-protocol/source-location.ts';
import {
    createCaseId,
    createDefaultWorkId,
    workIdentityKey,
    type CaseId,
    type WorkId
} from '../test-backbone/identity.ts';
import {
    noTestLeakDiagnostics,
    runStatusFromPlan,
    type RunResult,
    type RunnerError,
    type PerTestResult
} from '../engine/run-result.ts';
import { summaryRunTimings } from '../engine/run-timings.ts';
import { familyCatalog } from './family-catalog.ts';
import type { TestPlan } from './run-engine-primitives.ts';
import { selectedCollectedRunPlan } from './run-selection.ts';
import { caseDataFacts, collectedCaseExecutionFacts } from './run-case-facts.ts';
import type {
    FrozenWorkloadInput,
    CollectedRunCase,
    CollectedRunFile,
    CollectedOrphanedNode,
    CollectedRunPlan,
    ResolvedRunPlan,
    ResolvedRun,
    RunCollectionRoot
} from './run-types.ts';

export function runCollectionRootFromResolvedPlan(plan: ResolvedRunPlan): RunCollectionRoot {
    const { root } = plan.kind === 'local' ? plan.testPlan : plan.collectedPlan;
    const { capture, duplicateExecution, timeoutMilliseconds } = root.controls;

    return {
        annotations: root.annotations,
        controls: {
            ...capture === null ? {} : { capture },
            ...duplicateExecution === null ? {} : { duplicateExecution },
            ...timeoutMilliseconds === null ? {} : { timeoutMilliseconds }
        },
        title: root.title
    };
}

function suiteTitles(suitePath: TestPlan['cases'][number]['suitePath']): readonly string[] {
    return suitePath.map(function toTitle(entry) {
        return entry.title;
    });
}

function resolvedSuitePath(suitePath: TestPlan['cases'][number]['suitePath']): CollectedRunCase['suitePath'] {
    return suitePath.map(function resolveSuiteEntry(entry) {
        return {
            definitionLocations: resolveSourceLocations(entry.definitionLocations),
            title: entry.title
        };
    });
}

type RunPeriod = {
    readonly completedAtMicroseconds: number;
    readonly startedAtMicroseconds: number;
};

type RunResultTiming = Pick<RunResult, 'leakDiagnostics' | 'planStatus' | 'processUsage'> & RunPeriod & {
    readonly testExecutionWallTimeMicroseconds: number;
};

type RunWithoutTests = Pick<RunResult, 'planStatus' | 'runnerErrors'> & RunPeriod;

export type CollectedRunCaseEntry = {
    readonly file: string;
    readonly id: CaseId;
    readonly testCase: CollectedRunCase;
    readonly workId: WorkId;
};

function collectedCaseId(file: string, testCase: CollectedRunCase): CaseId {
    return createCaseId(file, suiteTitles(testCase.suitePath), testCase.title, testCase.params);
}

function collectedCaseWorkId(file: string, testCase: CollectedRunCase): WorkId {
    return testCase.workId ?? createDefaultWorkId(collectedCaseId(file, testCase));
}

function collectedCases(files: readonly CollectedRunFile[]): readonly {
    readonly file: string;
    readonly testCase: CollectedRunCase;
}[] {
    return files.flatMap(function collectFileCases(file) {
        return file.cases.map(function collectCase(testCase) {
            return {
                file: file.file,
                testCase
            };
        });
    });
}

function hasVerdict(verdict: PerTestResult['verdict']): (testResult: PerTestResult) => boolean {
    return function resultHasVerdict(testResult) {
        return testResult.verdict === verdict;
    };
}

function countSuites(plan: CollectedRunPlan, perTest: readonly PerTestResult[]): RunResult['bySuite'] {
    const counts = new Map<string, RunResult['bySuite'][string]>();
    const executedIds = new Set(perTest.map(function toIdentityKey(testResult) {
        return workIdentityKey(testResult.workId);
    }));

    function countSuitePath(
        suitePath: CollectedRunCase['suitePath'],
        field: keyof RunResult['bySuite'][string]
    ): void {
        let key = '';
        for (const [ index, entry ] of suitePath.entries()) {
            key = index === 0 ? entry.title : `${key} > ${entry.title}`;
            const suite = counts.get(key) ?? { discovered: 0, executed: 0, planned: 0 };
            counts.set(key, { ...suite, [field]: suite[field] + 1 });
        }
    }

    for (const collectedCase of collectedCases(plan.discoveredFiles)) {
        countSuitePath(collectedCase.testCase.suitePath, 'discovered');
    }

    for (const collectedCase of collectedCases(plan.files)) {
        countSuitePath(collectedCase.testCase.suitePath, 'planned');

        if (executedIds.has(workIdentityKey(collectedCaseWorkId(collectedCase.file, collectedCase.testCase)))) {
            countSuitePath(collectedCase.testCase.suitePath, 'executed');
        }
    }

    return Object.fromEntries(counts);
}

function countOutcomes(plan: CollectedRunPlan, perTest: readonly PerTestResult[]): RunResult['summary'] {
    const discovered = collectedCases(plan.discoveredFiles).length;
    const planned = collectedCases(plan.files).length;

    return {
        crashed: perTest.filter(hasVerdict('crashed')).length,
        defined: plan.defined,
        discovered,
        failed: perTest.filter(hasVerdict('fail')).length,
        inconclusive: perTest.filter(hasVerdict('inconclusive')).length,
        passed: perTest.filter(hasVerdict('pass')).length,
        planned,
        processExhausted: perTest.filter(hasVerdict('process-exhausted')).length,
        runtimePolicy: perTest.filter(hasVerdict('runtime-policy')).length,
        skipped: perTest.filter(hasVerdict('skip')).length
    };
}

function collectRunPlanFile(
    file: string,
    cases: readonly TestPlan['cases'][number][],
    plan: TestPlan
): CollectedRunFile {
    return {
        cases: cases.map(function collectCase(testCase): CollectedRunCase {
            return {
                implementationDeclaration: implementationDeclarations(plan).get(workIdentityKey(testCase.workId)) ??
                    null,
                ...collectedCaseExecutionFacts(testCase),
                annotations: testCase.annotations,
                controls: testCase.controls,
                definitionLocations: resolveSourceLocations(testCase.definitionLocations),
                params: testCase.id.params,
                resourceAttachments: testCase.resourceAttachments,
                suitePath: resolvedSuitePath(testCase.suitePath),
                testFamily: testCase.testFamily,
                title: testCase.id.title,
                workId: testCase.workId,
                workloadParameters: testCase.workloadParameters
            };
        }),
        file
    };
}

function collectedRunFilesFromCases(
    cases: readonly TestPlan['cases'][number][],
    plan: TestPlan
): readonly CollectedRunFile[] {
    const files = new Map<string, TestPlan['cases'][number][]>();

    for (const testCase of cases) {
        const file = testCase.id.file ?? '';
        files.set(file, [ ...files.get(file) ?? [], testCase ]);
    }

    return Array.from(files, function collectFile([ file, fileCases ]) {
        return collectRunPlanFile(file, fileCases, plan);
    });
}

function collectedOrphanedNodes(testPlan: TestPlan): readonly CollectedOrphanedNode[] {
    return testPlan.orphans.map(function collectOrphan(orphan) {
        return {
            ...orphan,
            definitionLocations: resolveSourceLocations(orphan.definitionLocations)
        };
    });
}

function resolvedTestPlanCaseDefinitionLocations(testCase: TestPlan['cases'][number]): TestPlan['cases'][number] {
    return {
        ...testCase,
        definitionLocations: resolveSourceLocations(testCase.definitionLocations),
        suitePath: resolvedSuitePath(testCase.suitePath)
    };
}

function resolvedTestPlanOrphanDefinitionLocations(orphan: TestPlan['orphans'][number]): TestPlan['orphans'][number] {
    return {
        ...orphan,
        definitionLocations: resolveSourceLocations(orphan.definitionLocations)
    };
}

function resolvedCaseLocations(items: TestPlan['cases']): TestPlan['cases'] {
    const [ firstItem, ...remainingItems ] = items;

    return [
        resolvedTestPlanCaseDefinitionLocations(firstItem),
        ...remainingItems.map(resolvedTestPlanCaseDefinitionLocations)
    ];
}

export function resolvedTestPlanDefinitionLocations(testPlan: TestPlan): TestPlan {
    return {
        ...testPlan,
        cases: resolvedCaseLocations(testPlan.cases),
        discoveredCases: resolvedCaseLocations(testPlan.discoveredCases),
        orphans: testPlan.orphans.map(resolvedTestPlanOrphanDefinitionLocations)
    };
}

export function collectedRunPlanFromTestPlanCases(
    testPlan: TestPlan,
    cases: readonly TestPlan['cases'][number][]
): CollectedRunPlan {
    return {
        implementations: implementationPlan(testPlan)?.catalog ?? null,
        family: familyCatalog(testPlan),
        defined: testPlan.defined,
        discoveredFiles: collectedRunFilesFromCases(testPlan.discoveredCases, testPlan),
        files: collectedRunFilesFromCases(cases, testPlan),
        orphans: collectedOrphanedNodes(testPlan),
        root: {
            annotations: testPlan.root.annotations,
            controls: testPlan.root.controls,
            title: testPlan.root.title
        }
    };
}

export function collectedRunPlanFromTestPlan(testPlan: TestPlan): CollectedRunPlan {
    return collectedRunPlanFromTestPlanCases(testPlan, testPlan.cases);
}

export function collectedRunCaseEntries(plan: CollectedRunPlan): readonly CollectedRunCaseEntry[] {
    return collectedCases(plan.files).map(function toCaseEntry(collectedCase) {
        const id = collectedCaseId(collectedCase.file, collectedCase.testCase);

        return {
            ...collectedCase,
            ...caseDataFacts(collectedCase.testCase),
            id,
            workId: collectedCaseWorkId(collectedCase.file, collectedCase.testCase)
        };
    });
}

export function orderPerTestResultsByPlan(
    collectedPlan: CollectedRunPlan,
    perTest: readonly PerTestResult[]
): readonly PerTestResult[] {
    const results = new Map(perTest.map(function toEntry(result) {
        return [ workIdentityKey(result.workId), result ];
    }));

    return collectedRunCaseEntries(collectedPlan).flatMap(function toResult(entry) {
        const result = results.get(workIdentityKey(entry.workId));

        return result === undefined ? [] : [ result ];
    });
}

function fileEntryKey(entry: CollectedRunCaseEntry): string {
    return entry.file;
}

function collectedRunFileFromEntries(
    file: string,
    entries: readonly CollectedRunCaseEntry[]
): CollectedRunFile {
    return {
        cases: entries.map(function toCollectedCase(entry) {
            return entry.testCase;
        }),
        file
    };
}

export function collectedRunPlanFromEntries(
    plan: CollectedRunPlan,
    entries: readonly CollectedRunCaseEntry[]
): CollectedRunPlan {
    return {
        ...plan,
        files: Array.from(
            Map.groupBy(entries, fileEntryKey),
            function toCollectedFile([ file, fileEntries ]) {
                return collectedRunFileFromEntries(file, fileEntries);
            }
        )
    };
}

export function createRunResultFromCollectedPlan(
    plan: CollectedRunPlan,
    perTest: readonly PerTestResult[],
    runnerErrors: readonly RunnerError[],
    timing: RunResultTiming
): RunResult {
    const summary = countOutcomes(plan, perTest);

    return {
        preparationFacts: null,
        baselineReports: [],
        resourceChecks: [],
        resourceVersions: [],
        artifacts: [],
        bySuite: countSuites(plan, perTest),
        leakDiagnostics: timing.leakDiagnostics,
        orphans: plan.orphans,
        perTest,
        planStatus: timing.planStatus,
        processUsage: timing.processUsage,
        runnerErrors,
        status: runStatusFromPlan(summary, runnerErrors, timing.planStatus),
        summary,
        timings: summaryRunTimings({
            testExecutionWallTimeMicroseconds: timing.testExecutionWallTimeMicroseconds,
            totalWallTimeMicroseconds: timing.completedAtMicroseconds - timing.startedAtMicroseconds
        })
    };
}

export function createRunResultWithoutTests(plan: CollectedRunPlan, run: RunWithoutTests): RunResult {
    return createRunResultFromCollectedPlan(plan, [], run.runnerErrors, {
        completedAtMicroseconds: run.completedAtMicroseconds,
        leakDiagnostics: noTestLeakDiagnostics,
        planStatus: run.planStatus,
        processUsage: null,
        startedAtMicroseconds: run.startedAtMicroseconds,
        testExecutionWallTimeMicroseconds: 0
    });
}

export function collectedWorkloadInputs(plan: CollectedRunPlan): readonly FrozenWorkloadInput[] {
    return collectedRunCaseEntries(plan).map(function workloadInput(entry) {
        return { work: entry.workId, parameters: entry.testCase.workloadParameters };
    });
}

export function emptyRunPlanStatus(run: ResolvedRun, plan: CollectedRunPlan): 'empty-selection' | 'empty-shard' {
    const selection = selectedCollectedRunPlan(plan, run.request.selection);
    return run.request.lastFailed && selection.files.length === 0 ? 'empty-selection' : 'empty-shard';
}
