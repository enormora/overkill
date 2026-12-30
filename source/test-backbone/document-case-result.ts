import { createBodyOutcome } from './body-outcome.ts';
import { failedBody, interruptedBody, type BodyResultContext } from './case-body-execution.ts';
import type { CaseBodyCompletion } from './case-interruption.ts';
import type { RemoteCaseResult } from './remote-case-body.ts';
import type { RunnerError } from './runner-error.ts';
import type { TestPlanCase } from './test-plan.ts';
import {
    singleAttemptResult,
    verdictFromOutcome,
    type ExecutedCase,
    type PerTestResult,
    type TestOutcome
} from './test-result.ts';

type HostCompletion = {
    readonly outcome: TestOutcome | null;
    readonly runnerErrors: readonly RunnerError[];
};
type DocumentCaseCompletion = HostCompletion & Pick<PerTestResult, 'verdict'>;

export type FinishedDocumentRequest = {
    readonly completion: CaseBodyCompletion<RemoteCaseResult>;
    readonly context: BodyResultContext;
};

function mergeOutcomes(page: TestOutcome, host: TestOutcome | null): TestOutcome | null {
    if (page.kind !== 'fail') {
        return host?.kind === 'pass' ? page : host;
    }
    return host?.kind === 'fail' ? { ...page, failures: [ ...page.failures, ...host.failures ] } : page;
}

function completedOnHost(host: HostCompletion): DocumentCaseCompletion {
    const { outcome, runnerErrors } = host;
    return { outcome, verdict: outcome === null ? 'runtime-policy' : verdictFromOutcome(outcome), runnerErrors };
}

function completedInDocument(page: RemoteCaseResult, host: HostCompletion): DocumentCaseCompletion {
    const runnerErrors = [ ...page.runnerErrors, ...host.runnerErrors ];
    return page.kind === 'crashed'
        ? { outcome: null, verdict: 'crashed', runnerErrors }
        : completedOnHost({ outcome: mergeOutcomes(page.outcome, host.outcome), runnerErrors });
}

export function completeDocumentRequest(
    testCase: TestPlanCase,
    finished: FinishedDocumentRequest
): DocumentCaseCompletion {
    const { completion, context } = finished;
    const hostBody = completion.kind === 'threw'
        ? failedBody({ context, error: completion.error, testCase })
        : interruptedBody(context);
    const { runnerErrors } = hostBody;
    const host = { outcome: createBodyOutcome(context.recorder, hostBody, true), runnerErrors };
    if (completion.kind === 'interrupted') {
        const { outcome, verdict } = completion.result.result;
        return { outcome, verdict, runnerErrors };
    }
    return completion.kind === 'returned' ? completedInDocument(completion.value, host) : completedOnHost(host);
}

export function executedDocumentCase(
    testCase: TestPlanCase,
    completion: DocumentCaseCompletion,
    durationMicroseconds: number
): ExecutedCase {
    const { definitionLocations, id, workId } = testCase;
    const { outcome, runnerErrors, verdict } = completion;
    return {
        result: singleAttemptResult(
            { definitionLocations, id, outcome, verdict, workId, durationMicroseconds },
            { index: 0 }
        ),
        runnerErrors,
        durationMicroseconds
    };
}
