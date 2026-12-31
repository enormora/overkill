import { lateAssertionDiagnosticId } from '../test-backbone/assertion-lifetime.ts';
import {
    caseIdentityKey,
    workIdentityKey,
    createDefaultWorkId,
    type AttemptId,
    type CaseId,
    type WorkId
} from '../test-backbone/identity.ts';
import {
    markRunStop,
    type PerTestResult,
    type PropertyCaseEvidence,
    type RunnerError
} from '../engine/run-result.ts';
import type { RetryArtifactPolicy } from '../config/execution.ts';
import type { TimeoutPolicy } from '../config/types.ts';
import { createStoredValue, type StoredValue } from '../stored-value.ts';
import { trackCaseExecutionWindow } from './case-execution-window.ts';
import {
    createSupervisedCaseResults,
    type ActiveCaseEvidence,
    type SupervisedCaseResults
} from './supervised-case-results.ts';
import {
    createSupervisedRunEvidence,
    type SupervisedEvidenceBoundary,
    type SupervisedRunEvidence
} from './supervised-run-evidence.ts';
import type { RunRequest, CollectedRunPlan } from './run-types.ts';

function createCollectedCaseCatalog(collectedPlan: CollectedRunPlan): ReadonlyMap<string, SupervisedCase> {
    const entries: [string, SupervisedCase][] = [];

    for (const file of collectedPlan.files) {
        for (const testCase of file.cases) {
            const id = {
                file: file.file,
                params: testCase.params,
                suite: testCase.suitePath.map(function toTitle(suite) {
                    return suite.title;
                }),
                title: testCase.title
            };

            const workId = testCase.workId ?? createDefaultWorkId(id);

            entries.push([ workIdentityKey(workId), {
                capture: testCase.controls.capture,
                id,
                workId
            } ]);
        }
    }

    const catalog = new Map(entries);
    if (catalog.size !== entries.length) {
        throw new TypeError('Frozen catalog contains duplicate work identities.');
    }
    return catalog;
}

const collectedCaseCatalogs = new WeakMap<CollectedRunPlan, ReadonlyMap<string, SupervisedCase>>();

export function collectedCasesByKey(collectedPlan: CollectedRunPlan): ReadonlyMap<string, SupervisedCase> {
    const cached = collectedCaseCatalogs.get(collectedPlan);
    if (cached !== undefined) {
        return cached;
    }

    const catalog = createCollectedCaseCatalog(collectedPlan);
    collectedCaseCatalogs.set(collectedPlan, catalog);
    return catalog;
}

export type StoredRunValue<Value> = StoredValue<Value>;
export const createStoredRunValue: <Value>(value: Value) => StoredRunValue<Value> = createStoredValue;

const microsecondsPerMillisecond = 1000;

type ActiveCaseTiming = {
    readonly startedAtMicroseconds: number;
};

export type ExecutionTimeLimit = {
    readonly remainingMilliseconds: number;
    readonly timeout: 'collection' | 'hard';
    readonly timeoutMilliseconds: number;
};

export function executionTimeLimit(
    activeCases: Iterable<ActiveCaseTiming>,
    nowMicroseconds: number,
    timeoutPolicy: Pick<TimeoutPolicy, 'collectionMilliseconds' | 'hardMilliseconds'>
): ExecutionTimeLimit {
    const starts = Array.from(activeCases, function toStart(activeCase) {
        return activeCase.startedAtMicroseconds;
    });

    if (starts.length === 0) {
        const { collectionMilliseconds } = timeoutPolicy;

        return {
            remainingMilliseconds: collectionMilliseconds,
            timeout: 'collection',
            timeoutMilliseconds: collectionMilliseconds
        };
    }

    const elapsedMilliseconds = (nowMicroseconds - Math.min(...starts)) / microsecondsPerMillisecond;

    return {
        remainingMilliseconds: Math.max(0, timeoutPolicy.hardMilliseconds - elapsedMilliseconds),
        timeout: 'hard',
        timeoutMilliseconds: timeoutPolicy.hardMilliseconds
    };
}

export type SupervisedCase = {
    readonly capture: RunRequest['capture'] | null;
    readonly definitionLocations?: PerTestResult['definitionLocations'];
    readonly id: CaseId;
    readonly workId: WorkId;
};

export type ActiveSupervisedCase = ActiveCaseEvidence & SupervisedCase;

type RunCaseResults = SupervisedCaseResults<ActiveSupervisedCase, SupervisedCase>;

export type SupervisedRunState =
    Pick<
        RunCaseResults,
        'assertEvent' |
        'assertResults' |
        'caseExecutionWindow' |
        'perTestResults' |
        'recordPerTestResult' |
        'terminalCases'
    > &
    Pick<
        SupervisedRunEvidence,
        'artifacts' |
        'caseArtifacts' |
        'recordArtifact' |
        'recordBoundaryFailure' |
        'recordResourceCheck' |
        'resourceChecks'
    > &
    {
        readonly recordPropertyProgress: (key: string, attempt: number, evidence: PropertyCaseEvidence) => void;
        readonly recordBenchmarkProgress: (key: string, result: NonNullable<PerTestResult['benchmark']>) => void;
        readonly activeCases: ReadonlyMap<string, ActiveSupervisedCase>;
        readonly captureMode: (capture: RunRequest['capture']) => RunRequest['capture'];
        readonly addActiveCase: (
            key: string,
            testCase: SupervisedCase,
            startedAtMicroseconds: number,
            attempt: AttemptId
        ) => void;
        readonly recordTestAttemptResult: (
            key: string,
            result: PerTestResult,
            completion: 'final' | 'retry',
            completedAtMicroseconds: number
        ) => void;
        readonly beginOutputDraining: () => void;
        readonly recordCapturedOutput: (
            stream: 'stderr' | 'stdout',
            chunk: Uint8Array,
            capturedAtMicroseconds: number
        ) => void;
        readonly recordRunnerError: (error: RunnerError) => void;
        readonly recordRunInterruption: (error: RunnerError) => void;
        readonly recordRunnerErrors: (errors: readonly RunnerError[]) => void;
        readonly recordRuntimePolicyViolation: (capability: string, message: string) => void;
        readonly recordTerminalActiveCases: (
            verdict: PerTestResult['verdict'],
            completedAtMicroseconds: number
        ) => void;
        readonly removeActiveCase: (key: string) => void;
        readonly runnerErrors: () => readonly RunnerError[];
    };

function singleAttribution<Value>(values: readonly Value[]): Value | null {
    const [ value = null ] = values;

    return values.length === 1 ? value : null;
}

function runtimePolicyPhase(activeCaseCount: number): 'body' | 'out-of-test' {
    return activeCaseCount === 0 ? 'out-of-test' : 'body';
}

function createRuntimePolicyError(
    activeCases: ReadonlyMap<string, ActiveSupervisedCase>,
    capability: string,
    message: string
): RunnerError {
    const policyActiveCaseIds = Array.from(activeCases.values(), function toCaseId(testCase) {
        return testCase.id;
    });
    const policyActiveWorkIds = Array.from(activeCases.values(), function toWorkId(testCase) {
        return testCase.workId;
    });
    const phase = runtimePolicyPhase(policyActiveCaseIds.length);

    return {
        attributedToAttempt: singleAttribution(Array.from(activeCases.values(), function attempt(testCase) {
            return testCase.attempt;
        })),
        attributedTo: singleAttribution(policyActiveCaseIds),
        attributedToWork: singleAttribution(policyActiveWorkIds),
        cause: {
            activeCases: policyActiveCaseIds,
            activeWork: policyActiveWorkIds,
            capability,
            phase,
            strictness: 'observed'
        },
        diagnostics: [
            { label: 'capability', value: capability },
            { label: 'phase', value: phase },
            { label: 'strictness', value: 'observed' }
        ],
        message,
        subtype: 'runtime-policy'
    };
}

function processEnvironmentPolicyError(error: RunnerError): boolean {
    const { cause } = error;

    return error.subtype === 'runtime-policy' &&
        typeof cause === 'object' &&
        cause !== null &&
        Reflect.get(cause, 'capability') === 'process-env';
}

function processEnvironmentBoundary(error: RunnerError): string {
    if (error.attributedTo === null) {
        return 'out-of-test';
    }

    return caseIdentityKey(error.attributedTo);
}

export function isLateAssertionDiagnostic(error: RunnerError): boolean {
    return lateAssertionDiagnosticId(error) !== null;
}

function runtimeDiagnosticKey(error: RunnerError): string | null {
    const lateAssertionId = lateAssertionDiagnosticId(error);
    if (lateAssertionId !== null) {
        return `late-assertion:${lateAssertionId}`;
    }
    if (!processEnvironmentPolicyError(error)) {
        return null;
    }

    return `process-env:${processEnvironmentBoundary(error)}`;
}

function runtimeDiagnosticKeys(errors: readonly RunnerError[]): ReadonlySet<string> {
    return new Set(errors.flatMap(function toPolicyKey(error) {
        const key = runtimeDiagnosticKey(error);

        return key ?? [];
    }));
}

export function deduplicatedRuntimePolicyErrors(errors: readonly RunnerError[]): readonly RunnerError[] {
    const diagnosticKeys = new Set<string>();

    return errors.filter(function notDuplicatedProcessEnvironmentError(error) {
        const key = runtimeDiagnosticKey(error);

        if (key === null) {
            return true;
        }

        if (diagnosticKeys.has(key)) {
            return false;
        }

        diagnosticKeys.add(key);

        return true;
    });
}

export function deduplicatedChildRuntimePolicyErrors(
    childErrors: readonly RunnerError[],
    supervisorErrors: readonly RunnerError[]
): readonly RunnerError[] {
    const supervisorKeys = runtimeDiagnosticKeys(supervisorErrors);

    return childErrors.filter(function notDuplicatedBySupervisor(error) {
        const key = runtimeDiagnosticKey(error);

        return key === null || !supervisorKeys.has(key);
    });
}

type OutputCaptureState = {
    readonly active: ReadonlyMap<string, ActiveSupervisedCase>;
    readonly outputDraining: ReadonlyMap<string, ActiveSupervisedCase>;
    readonly terminalOutputDraining: boolean;
};

function outputCases(cases: OutputCaptureState): ReadonlyMap<string, ActiveSupervisedCase> {
    return cases.active.size === 0 && cases.terminalOutputDraining ? cases.outputDraining : cases.active;
}

export function createSupervisedRunState(
    artifactPolicy: RetryArtifactPolicy,
    outputLimitBytes = 1_048_576,
    boundary?: SupervisedEvidenceBoundary
): SupervisedRunState {
    const cases = {
        active: new Map<string, ActiveSupervisedCase>(),
        interruptedByPolicy: new Map<string, ActiveSupervisedCase>(),
        outputDraining: new Map<string, ActiveSupervisedCase>(),
        terminalOutputDraining: false
    };
    const evidence = createSupervisedRunEvidence(
        artifactPolicy,
        outputLimitBytes,
        function activeBoundaryWork() {
            return Array.from(cases.active.values(), function activeWork(active) {
                return { work: active.workId, attempt: active.attempt };
            });
        },
        boundary
    );
    const results = createSupervisedCaseResults<ActiveSupervisedCase, SupervisedCase>(
        cases.active,
        evidence.retainAttemptArtifacts
    );
    const runnerErrors: RunnerError[] = [];
    const recordTerminalActiveCases = function recordTerminalActiveCases(
        verdict: PerTestResult['verdict'],
        completedAtMicroseconds: number
    ): void {
        const interrupted = verdict === 'crashed'
            ? new Map([ ...cases.interruptedByPolicy, ...cases.active ])
            : cases.active;
        results.recordTerminalCases(interrupted, verdict, completedAtMicroseconds);

        cases.active.clear();
        if (verdict === 'crashed') {
            cases.interruptedByPolicy.clear();
        }
    };

    return {
        assertEvent: results.assertEvent,
        assertResults: results.assertResults,
        resourceChecks: evidence.resourceChecks,
        recordResourceCheck: evidence.recordResourceCheck,
        captureMode(capture) {
            const captureCases = cases.active.size === 0 ? cases.outputDraining : cases.active;
            const [ captureCase ] = captureCases.values();

            return capture === 'live' || captureCases.size !== 1 ? capture : captureCase?.capture ?? capture;
        },
        recordPropertyProgress(key, attempt, property) {
            const active = cases.active.get(key);
            if (active?.attempt.index === attempt) {
                cases.active.set(key, { ...active, property });
            }
        },
        recordBenchmarkProgress(key, result) {
            const active = cases.active.get(key);
            if (active !== undefined) {
                cases.active.set(key, { ...active, benchmark: result });
            }
        },
        activeCases: cases.active,
        addActiveCase(key, testCase, startedAtMicroseconds, attempt) {
            if (cases.active.size === 0) {
                cases.outputDraining.clear();
            }
            cases.active.set(key, { ...testCase, property: null, benchmark: null, attempt, startedAtMicroseconds });
        },
        artifacts: evidence.artifacts,
        caseArtifacts: evidence.caseArtifacts,
        terminalCases: results.terminalCases,
        perTestResults: results.perTestResults,
        beginOutputDraining() {
            cases.terminalOutputDraining = true;
        },
        recordCapturedOutput(stream, chunk, capturedAtMicroseconds) {
            const captureWindow = outputCases(cases);
            const activeWork = Array.from(captureWindow.values(), function capturedWork(testCase) {
                return { attempt: testCase.attempt, work: testCase.workId };
            });
            evidence.recordCapturedOutput(activeWork, stream, chunk, capturedAtMicroseconds);
        },
        recordBoundaryFailure: evidence.recordBoundaryFailure,
        recordArtifact: evidence.recordArtifact,
        recordTestAttemptResult(key, result, completion, completedAtMicroseconds) {
            const finishedCase = results.recordTestAttemptResult(key, result, completion, completedAtMicroseconds);
            if (finishedCase !== undefined) {
                cases.outputDraining.set(key, finishedCase);
            }
        },
        recordPerTestResult: results.recordPerTestResult,
        recordRunInterruption(error) {
            runnerErrors.push(markRunStop(error, 'interrupted'));
        },
        recordRunnerError(error) {
            runnerErrors.push(error);
        },
        recordRunnerErrors(errors) {
            runnerErrors.push(...errors);
        },
        recordRuntimePolicyViolation(capability, message) {
            runnerErrors.push(markRunStop(createRuntimePolicyError(cases.active, capability, message), 'interrupted'));
            for (const [ key, active ] of cases.active) {
                cases.interruptedByPolicy.set(key, active);
            }
            recordTerminalActiveCases('runtime-policy', 0);
        },
        recordTerminalActiveCases,
        removeActiveCase(key) {
            cases.active.delete(key);
            cases.interruptedByPolicy.delete(key);
        },
        runnerErrors() {
            return runnerErrors;
        },
        caseExecutionWindow: results.caseExecutionWindow
    };
}

export function measureCaseExecutionWindow(states: readonly SupervisedRunState[]): number {
    const combined = trackCaseExecutionWindow();
    for (const state of states) {
        const window = state.caseExecutionWindow();
        if (window !== null) {
            combined.observe(window.startedAtMicroseconds, window.endedAtMicroseconds);
        }
    }
    const window = combined.window();
    return window === null ? 0 : Math.max(0, window.endedAtMicroseconds - window.startedAtMicroseconds);
}
