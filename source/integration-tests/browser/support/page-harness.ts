import { resolveSourceLocations } from '../../../assertion-protocol/source-location.ts';
import {
    createTestPlanFromTestFiles,
    runPageTest,
    type PageTestResult
} from '../../../packages/browser/in-page.entry-point.ts';
import type { RunnerError } from '../../../test-backbone/runner-error.ts';
import type { TestPlan } from '../../../test-backbone/test-plan.ts';
import { loadTestFile, type AuthoredFile } from './authored-files.ts';
import { summarizeResult, type PageRun } from './test-run-summary.ts';

const cancellation = new AbortController();

function causeMessages(error: unknown): readonly string[] {
    return error instanceof Error ? [ error.message, ...causeMessages(error.cause) ] : [];
}

function describeError(error: RunnerError): PageRun['errors'][number] {
    return {
        attributed: error.attributedToWork !== null,
        message: error.message,
        rootCause: causeMessages(error.cause).at(-1) ?? null
    };
}

function describeRun(run: PageTestResult): PageRun {
    const { executed } = run;
    const [ location ] = resolveSourceLocations(executed.result.definitionLocations);
    return {
        errors: executed.runnerErrors.map(describeError),
        location: location.kind === 'known' ? `${location.file}:${location.line}` : 'unknown',
        summary: summarizeResult(executed.result)
    };
}

async function planFile(file: AuthoredFile): Promise<TestPlan> {
    return createTestPlanFromTestFiles({
        files: [ await loadTestFile(file) ],
        root: { annotations: {}, controls: {}, title: 'page' }
    });
}

export async function runTests(file: AuthoredFile, titles: readonly string[] | null): Promise<readonly PageRun[]> {
    const plan = await planFile(file);
    const selected = plan.cases.filter(function isSelected(planned) {
        return titles === null || titles.includes(planned.id.title);
    });
    const runs: PageRun[] = [];
    for (const { workId } of selected) {
        const result = await runPageTest({
            attempt: { index: 0 },
            plan,
            seed: 0n,
            signal: cancellation.signal,
            timeoutMilliseconds: 5000,
            work: workId
        });
        runs.push(describeRun(result));
    }
    return runs;
}
