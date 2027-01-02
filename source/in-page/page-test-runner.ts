import type { Clock } from '@enormora/clock';
import { workIdentityKey, type WorkId } from '../packages/engine/test-backbone.entry-point.ts';
import { runWithSelectedRuntimes } from '../packages/resources/resource-composition.entry-point.ts';
import { createStoredValue } from '../stored-value.ts';
import { pageLeakDiagnostics, type LeakDiagnostics } from '../test-backbone/leak-diagnostics.ts';
import type { TestPlan, TestPlanCase } from '../test-backbone/test-plan.ts';
import type { ExecutedCase } from '../test-backbone/test-result.ts';
import { recordPageTest, type PageTestBody } from './page-test-body.ts';
import { cancelledCase, crashedCase } from './page-test-completion.ts';
import {
    observeTestErrors,
    type ObserveUncaughtErrors,
    type UncaughtErrorObservation
} from './uncaught-error-observation.ts';

export type PageTestRequest = {
    readonly attempt: PageTestBody['attempt'];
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
    const executed = await runWithSelectedRuntimes(request.work, async function runSelectedTest() {
        return await recordPageTest({
            attempt: request.attempt,
            onCrash: errors.onCrash,
            seed: request.seed,
            signal: request.signal,
            testCase,
            timeoutMilliseconds: request.timeoutMilliseconds,
            wallClock
        });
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
