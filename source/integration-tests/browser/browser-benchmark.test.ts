import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite, test } from '@overkill-dev/test';
import type { RunResult } from '../../packages/engine/engine.entry-point.ts';
import { normalizeConfig, orchestrator } from '../../packages/run/run.entry-point.ts';
import { defaultRunRequest, isolatedRunStateDirectory } from '../../test-support/run-command-factory.ts';

const clickBenchmark = relative(process.cwd(), fileURLToPath(import.meta.resolve('./support/click-benchmark.ts')));

async function runClickBenchmark(): Promise<RunResult> {
    const config = normalizeConfig({
        profiles: {
            performance: {
                testFamily: 'benchmark',
                files: { include: [ clickBenchmark ] },
                timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 60_000, hardMilliseconds: 65_000 }
            }
        },
        runtimeStateDir: isolatedRunStateDirectory()
    });
    return await orchestrator.bench.run(
        {
            config: { ...config, reporters: [] },
            cwd: process.cwd(),
            engine: { kind: 'default' },
            request: defaultRunRequest({ profile: 'performance', paths: [ clickBenchmark ] })
        },
        { timing: null }
    );
}

type BudgetDecision = { readonly metric: string; readonly decision: string; };

function readBudgetDecisions(result: RunResult): readonly BudgetDecision[] {
    const budgets = result.perTest.flatMap(function readBudgets({ benchmark }) {
        return benchmark?.budgets ?? [];
    });
    return budgets.map(function readDecision(budget) {
        return { metric: budget.metric, decision: budget.decision };
    });
}

export const testNode = suite('Benchmarks in a real browser', [
    test('measures one native Playwright click per sample', async function (scope) {
        const result = await runClickBenchmark();
        scope.assert.deepEqual(
            { budgets: readBudgetDecisions(result), errors: result.runnerErrors, status: result.status },
            {
                budgets: [
                    { metric: 'clicks', decision: 'pass' },
                    { metric: 'durationMicroseconds', decision: 'pass' }
                ],
                errors: [],
                status: 'passed'
            }
        );
        return scope.assert.collect();
    })
]);
