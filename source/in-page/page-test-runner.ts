import type { Clock } from '@enormora/clock';
import { workIdentityKey } from '../packages/engine/test-backbone.entry-point.ts';
import { createStoredValue } from '../stored-value.ts';
import type { AttemptId, WorkId } from '../test-backbone/identity.ts';
import type { LeakDiagnostics } from '../test-backbone/leak-diagnostics.ts';
import type { TestPlan, TestPlanCase } from '../test-backbone/test-plan.ts';
import type { ExecutedCase } from '../test-backbone/test-result.ts';
import { cancelledCase, crashedCase, recordPageTest } from './page-test-body.ts';
import {
    observeTestErrors,
    type ObserveUncaughtErrors,
    type UncaughtErrorObservation
} from './uncaught-error-observation.ts';

export type PageTestRequest = {
    readonly attempt: AttemptId;
    readonly plan: TestPlan;
    readonly seed: bigint;
    readonly signal: AbortSignal;
    readonly timeoutMilliseconds: number | null;
    readonly work: WorkId;
};

export type PageTestResult = {
    readonly executed: ExecutedCase;
    readonly leakDiagnostics: LeakDiagnostics;
};

export type RunPageTest = (request: PageTestRequest) => Promise<PageTestResult>;

export type PageTestRunnerDependencies = {
    readonly observeUncaughtErrors: ObserveUncaughtErrors;
    readonly wallClock: Clock;
};

type DocumentState = 'crashed' | 'running' | 'unused' | 'used';

const pageLeakDiagnostics: LeakDiagnostics = Object.freeze({
    activeResources: { kind: 'unavailable', reason: 'A browser page cannot list its active resources.' },
    promises: { kind: 'unavailable', reason: 'A browser page cannot observe pending promises.' }
});

function plannedCase(plan: TestPlan, work: WorkId): TestPlanCase {
    const key = workIdentityKey(work);
    const planned = plan.cases.find(function hasWorkIdentity(testCase) {
        return workIdentityKey(testCase.workId) === key;
    });
    if (planned === undefined) {
        throw new TypeError(`The page has no test ${key}.`);
    }
    return planned;
}

function assertAcceptsTest(state: DocumentState): void {
    if (state === 'running') {
        throw new Error('This page is already running a test. Run one test at a time in a page.');
    }
    if (state === 'crashed') {
        throw new Error('An uncaught error ended an earlier test in this page. Load a new page for the next test.');
    }
}

async function completeObservedTest(
    request: PageTestRequest,
    testCase: TestPlanCase,
    errors: UncaughtErrorObservation,
    wallClock: Clock
): Promise<ExecutedCase> {
    const executed = await recordPageTest({
        attempt: request.attempt,
        onCrash: errors.onCrash,
        seed: request.seed,
        signal: request.signal,
        testCase,
        timeoutMilliseconds: request.timeoutMilliseconds,
        wallClock
    });
    await errors.waitForPendingErrors();
    const completed = errors.crashed() && executed.result.verdict === 'pass'
        ? crashedCase(testCase, executed.durationMicroseconds)
        : executed;
    return { ...completed, runnerErrors: [ ...executed.runnerErrors, ...errors.stop() ] };
}

export function createPageTestRunner(dependencies: PageTestRunnerDependencies): RunPageTest {
    const state = createStoredValue<DocumentState>('unused');

    return async function runPageTest(request) {
        assertAcceptsTest(state.read());
        const testCase = plannedCase(request.plan, request.work);
        if (request.signal.aborted) {
            return { executed: cancelledCase(testCase, 0), leakDiagnostics: pageLeakDiagnostics };
        }
        const errors = observeTestErrors(
            dependencies.observeUncaughtErrors,
            state.read() === 'unused' ? { attempt: request.attempt, testCase } : null
        );
        state.write('running');
        try {
            return {
                executed: await completeObservedTest(request, testCase, errors, dependencies.wallClock),
                leakDiagnostics: pageLeakDiagnostics
            };
        } finally {
            errors.stop();
            state.write(errors.crashed() ? 'crashed' : 'used');
        }
    };
}
