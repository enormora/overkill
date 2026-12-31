import type { ReporterEvent } from '../engine/reporter.ts';
import type { PerTestResult } from '../engine/run-result.ts';
import { caseAttemptHistory } from '../engine/test-attempt-history.ts';
import { interruptedPropertyEvidence } from '../test-backbone/property-evidence.ts';
import { trackCaseExecutionWindow, type TimingWindow } from './case-execution-window.ts';
import { assertRuntimeEvent, assertRuntimeResults } from './runtime-evidence-acceptance.ts';

type SelectedCase = Pick<PerTestResult, 'id'>;

export type ActiveCaseEvidence = Pick<PerTestResult, 'benchmark' | 'id' | 'property' | 'workId'> & {
    readonly definitionLocations?: PerTestResult['definitionLocations'];
    readonly attempt: PerTestResult['attempts'][number]['attempt'];
    readonly startedAtMicroseconds: number;
};

export type SupervisedCaseResults<Case extends ActiveCaseEvidence, Selected extends SelectedCase> = {
    readonly assertEvent: (event: ReporterEvent, selected: ReadonlyMap<string, Selected>) => void;
    readonly assertResults: (results: readonly PerTestResult[], selected: ReadonlyMap<string, Selected>) => void;
    readonly recordTestAttemptResult: (
        key: string,
        result: PerTestResult,
        completion: 'final' | 'retry',
        completedAtMicroseconds: number
    ) => Case | undefined;
    readonly recordPerTestResult: (key: string, result: PerTestResult, completedAtMicroseconds: number) => void;
    readonly recordTerminalCases: (
        cases: ReadonlyMap<string, Case>,
        verdict: PerTestResult['verdict'],
        completedAtMicroseconds: number
    ) => void;
    readonly terminalCases: () => readonly PerTestResult[];
    readonly perTestResults: () => readonly PerTestResult[];
    readonly caseExecutionWindow: () => TimingWindow | null;
};

function terminalResult(
    testCase: ActiveCaseEvidence,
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

export function createSupervisedCaseResults<Case extends ActiveCaseEvidence, Selected extends SelectedCase>(
    activeCases: ReadonlyMap<string, Case>,
    retainAttemptArtifacts: (result: PerTestResult, attempts: readonly PerTestResult[]) => void
): SupervisedCaseResults<Case, Selected> {
    const perTest = new Map<string, PerTestResult>();
    const attemptResults = new Map<string, PerTestResult[]>();
    const pendingTerminal = new Set<string>();
    const caseTimings = trackCaseExecutionWindow();

    function observeAttemptCompletion(key: string, completedAtMicroseconds: number): Case | undefined {
        const activeCase = activeCases.get(key);
        if (activeCase !== undefined) {
            caseTimings.observe(activeCase.startedAtMicroseconds, completedAtMicroseconds);
        }
        return activeCase;
    }

    return {
        assertEvent(event, selected) {
            assertRuntimeEvent(event, selected, { active: activeCases, attempts: attemptResults, completed: perTest });
        },
        assertResults(results, selected) {
            assertRuntimeResults(results, selected, perTest, pendingTerminal);
        },
        terminalCases() {
            return Array.from(pendingTerminal).flatMap(function pendingResult(key) {
                const result = perTest.get(key);
                return result === undefined ? [] : [ result ];
            });
        },
        perTestResults() {
            const results = new Map(perTest);
            for (const [ key, attempts ] of attemptResults) {
                const last = attempts.at(-1);
                if (last !== undefined && !results.has(key)) {
                    results.set(key, caseAttemptHistory(last, attempts));
                }
            }
            return Array.from(results.values());
        },
        recordTestAttemptResult(key, result, completion, completedAtMicroseconds) {
            const previous = attemptResults.get(key) ?? [];
            const results = [ ...previous, result ];
            attemptResults.set(key, results);
            retainAttemptArtifacts(result, results);
            const activeCase = observeAttemptCompletion(key, completedAtMicroseconds);
            if (completion === 'final') {
                perTest.set(key, caseAttemptHistory(result, results));
                pendingTerminal.delete(key);
                return activeCase;
            }

            return undefined;
        },
        recordPerTestResult(key, result, completedAtMicroseconds) {
            observeAttemptCompletion(key, completedAtMicroseconds);
            perTest.set(key, result);
        },
        recordTerminalCases(cases, verdict, completedAtMicroseconds) {
            for (const [ key, testCase ] of cases) {
                pendingTerminal.add(key);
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
        },
        caseExecutionWindow: caseTimings.window
    };
}
