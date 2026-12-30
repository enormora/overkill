import { lateAssertionDiagnosticId } from '../test-backbone/assertion-lifetime.ts';
import type { ReporterEvent } from '../engine/reporter.ts';
import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import { resourceCheckSnapshotKey } from '../resource-check-snapshot.ts';
import { interruptedPropertyEvidence } from '../test-backbone/property-evidence.ts';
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
    type RunArtifact,
    type RunnerError
} from '../engine/run-result.ts';
import { caseAttemptHistory } from '../engine/test-attempt-history.ts';
import type { RetryArtifactPolicy } from '../config/execution.ts';
import type { TimeoutPolicy } from '../config/types.ts';
import { createStoredList, createStoredValue, type StoredValue } from '../stored-value.ts';
import { trackCaseExecutionWindow, type TimingWindow } from './case-execution-window.ts';
import { assertRuntimeEvent, assertRuntimeResults } from './runtime-evidence-acceptance.ts';
import {
    createBoundaryArtifactCapture,
    unknownBoundaryMetadata,
    type BoundaryArtifactCapture,
    type SupervisedBoundaryMetadata
} from './boundary-artifact-capture.ts';
import type { RunRequest, CollectedRunPlan } from './run-types.ts';
import { createSupervisedOutputCapture } from './supervised-output-capture.ts';

// eslint-disable-next-line import/max-dependencies -- This orchestration boundary consumes the resource-check protocol directly.
import { retainedRetryArtifacts } from './retry-artifact-retention.ts';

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

export type ActiveSupervisedCase = SupervisedCase & {
    readonly property: PropertyCaseEvidence | null;
    readonly benchmark: PerTestResult['benchmark'];
    readonly attempt: AttemptId;
    readonly startedAtMicroseconds: number;
};

export type SupervisedRunState = {
    readonly assertEvent: (event: ReporterEvent, selected: ReadonlyMap<string, SupervisedCase>) => void;
    readonly assertResults: (results: readonly PerTestResult[], selected: ReadonlyMap<string, SupervisedCase>) => void;
    readonly resourceChecks: () => readonly ResourceCheckSnapshot[];
    readonly recordResourceCheck: (snapshot: ResourceCheckSnapshot) => void;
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
    readonly artifacts: () => readonly RunArtifact[];
    readonly caseArtifacts: (work: WorkId, attempt: AttemptId) => readonly RunArtifact[];
    readonly recordTestAttemptResult: (
        key: string,
        result: PerTestResult,
        completion: 'final' | 'retry',
        completedAtMicroseconds: number
    ) => void;
    readonly perTestResults: () => readonly PerTestResult[];
    readonly terminalCases: () => readonly PerTestResult[];
    readonly beginOutputDraining: () => void;
    readonly recordCapturedOutput: (
        stream: 'stderr' | 'stdout',
        chunk: Uint8Array,
        capturedAtMicroseconds: number
    ) => void;
    readonly recordPerTestResult: (
        key: string,
        result: PerTestResult,
        completedAtMicroseconds: number
    ) => void;
    readonly recordBoundaryFailure: BoundaryArtifactCapture['recordFailure'];
    readonly recordArtifact: (artifact: RunArtifact) => void;
    readonly recordRunnerError: (error: RunnerError) => void;
    readonly recordRunInterruption: (error: RunnerError) => void;
    readonly recordRunnerErrors: (errors: readonly RunnerError[]) => void;
    readonly recordRuntimePolicyViolation: (capability: string, message: string) => void;
    readonly recordTerminalActiveCases: (verdict: PerTestResult['verdict'], completedAtMicroseconds: number) => void;
    readonly removeActiveCase: (key: string) => void;
    readonly runnerErrors: () => readonly RunnerError[];
    readonly caseExecutionWindow: () => TimingWindow | null;
};

function terminalResult(
    testCase: ActiveSupervisedCase,
    verdict: PerTestResult['verdict'],
    completedAtMicroseconds: number
): PerTestResult {
    return {
        property: interruptedPropertyEvidence(testCase.property),
        benchmark: testCase.benchmark === null ? null : { ...testCase.benchmark, status: 'incomplete' },
        attempts: [ {
            property: interruptedPropertyEvidence(testCase.property),
            benchmark: testCase.benchmark === null ? null : { ...testCase.benchmark, status: 'incomplete' },
            attempt: testCase.attempt,
            durationMicroseconds: Math.max(0, completedAtMicroseconds - testCase.startedAtMicroseconds),
            outcome: null,
            verdict
        } ],
        retried: null,
        definitionLocations: testCase.definitionLocations ?? [ { kind: 'unknown' } ],
        id: testCase.id,
        outcome: null,
        verdict,
        workId: testCase.workId,
        durationMicroseconds: Math.max(0, completedAtMicroseconds - testCase.startedAtMicroseconds)
    };
}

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
    boundary: () => SupervisedBoundaryMetadata = unknownBoundaryMetadata
): SupervisedRunState {
    const cases = {
        active: new Map<string, ActiveSupervisedCase>(),
        interruptedByPolicy: new Map<string, ActiveSupervisedCase>(),
        outputDraining: new Map<string, ActiveSupervisedCase>(),
        pendingTerminal: new Set<string>(),
        terminalOutputDraining: false
    };
    const retainedEvidence = {
        artifacts: createStoredList<RunArtifact>(),
        resourceChecks: new Map<string, ResourceCheckSnapshot>()
    };
    const captures = {
        output: createSupervisedOutputCapture(outputLimitBytes),
        boundary: createBoundaryArtifactCapture(retainedEvidence.artifacts, boundary, function activeBoundaryWork() {
            return Array.from(cases.active.values(), function activeWork(active) {
                return {
                    work: active.workId,
                    attempt: active.attempt
                };
            });
        })
    };
    const perTest = new Map<string, PerTestResult>();
    const attemptResults = new Map<string, PerTestResult[]>();
    const runnerErrors: RunnerError[] = [];
    const caseTimings = trackCaseExecutionWindow();
    const recordTerminalActiveCases = function recordTerminalActiveCases(
        verdict: PerTestResult['verdict'],
        completedAtMicroseconds: number
    ): void {
        const interrupted = verdict === 'crashed'
            ? new Map([ ...cases.interruptedByPolicy, ...cases.active ])
            : cases.active;
        for (const [ key, testCase ] of interrupted) {
            cases.pendingTerminal.add(key);
            const previous = attemptResults.get(key) ?? [];
            perTest.set(
                key,
                caseAttemptHistory(terminalResult(testCase, verdict, completedAtMicroseconds), [
                    ...previous,
                    terminalResult(testCase, verdict, completedAtMicroseconds)
                ])
            );
            caseTimings.observe(testCase.startedAtMicroseconds, completedAtMicroseconds);
        }

        cases.active.clear();
        if (verdict === 'crashed') {
            cases.interruptedByPolicy.clear();
        }
    };

    function recordFinalCaseResult(
        key: string,
        result: PerTestResult,
        activeCase: ActiveSupervisedCase | undefined
    ): void {
        perTest.set(key, result);
        cases.pendingTerminal.delete(key);
        if (activeCase !== undefined) {
            cases.outputDraining.set(key, activeCase);
        }
    }

    return {
        assertEvent(event, selected) {
            assertRuntimeEvent(event, selected, { active: cases.active, attempts: attemptResults, completed: perTest });
        },
        assertResults(results, selected) {
            assertRuntimeResults(results, selected, perTest, cases.pendingTerminal);
        },
        resourceChecks() {
            return Array.from(retainedEvidence.resourceChecks.values());
        },
        recordResourceCheck(snapshot) {
            const key = resourceCheckSnapshotKey(snapshot);
            if ((retainedEvidence.resourceChecks.get(key)?.revision ?? -1) < snapshot.revision) {
                retainedEvidence.resourceChecks.set(key, snapshot);
            }
        },
        captureMode(capture) {
            const captureCases = cases.active.size === 0 ? cases.outputDraining : cases.active;
            const [ captureCase ] = captureCases.values();

            return capture === 'live' || captureCases.size !== 1 ? capture : captureCase?.capture ?? capture;
        },
        recordPropertyProgress(key, attempt, evidence) {
            const active = cases.active.get(key);
            if (active?.attempt.index === attempt) {
                cases.active.set(key, { ...active, property: evidence });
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
        artifacts() {
            return retainedEvidence.artifacts.read();
        },
        caseArtifacts(work, attempt) {
            return captures.boundary.forAttempt(work, attempt);
        },
        terminalCases() {
            return Array.from(cases.pendingTerminal).flatMap(function pendingResult(key) {
                const result = perTest.get(key);
                return result === undefined ? [] : [ result ];
            });
        },
        perTestResults() {
            const results = new Map(perTest);
            for (const [ key, attempts ] of attemptResults) {
                const last = attempts.at(-1);
                const doesNotMatchesResults = !results.has(key);
                if (doesNotMatchesResults && last !== undefined) {
                    results.set(key, caseAttemptHistory(last, attempts));
                }
            }
            return Array.from(results.values());
        },
        beginOutputDraining() {
            cases.terminalOutputDraining = true;
        },
        recordCapturedOutput(stream, chunk, capturedAtMicroseconds) {
            const captureWindow = outputCases(cases);
            const activeWork = Array.from(captureWindow.values(), function capturedWork(testCase) {
                return { attempt: testCase.attempt, work: testCase.workId };
            });
            retainedEvidence.artifacts.append(
                captures.output.record(activeWork, stream, chunk, capturedAtMicroseconds)
            );
        },
        recordBoundaryFailure: captures.boundary.recordFailure,
        recordArtifact: captures.boundary.recordArtifact,
        recordTestAttemptResult(key, result, completion, completedAtMicroseconds) {
            const previous = attemptResults.get(key) ?? [];
            const results = [ ...previous, result ];
            attemptResults.set(key, results);
            const retained = retainedRetryArtifacts(
                retainedEvidence.artifacts.read(),
                [ caseAttemptHistory(result, results) ],
                artifactPolicy
            );
            retainedEvidence.artifacts.write(retained);
            const activeCase = cases.active.get(key);
            if (activeCase !== undefined) {
                caseTimings.observe(activeCase.startedAtMicroseconds, completedAtMicroseconds);
            }
            if (completion === 'final') {
                recordFinalCaseResult(key, caseAttemptHistory(result, results), activeCase);
            }
        },
        recordPerTestResult(key, result, completedAtMicroseconds) {
            const activeCase = cases.active.get(key);

            if (activeCase !== undefined) {
                caseTimings.observe(activeCase.startedAtMicroseconds, completedAtMicroseconds);
            }

            perTest.set(key, result);
        },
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
        caseExecutionWindow: caseTimings.window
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
