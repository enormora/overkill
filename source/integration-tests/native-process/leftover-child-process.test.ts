import { createTestFacade, suite } from '@overkill-dev/test';
import type { IntegrationExecution } from '../../config/types.ts';
import { executionTitle } from '../../test-support/execution-profile-title.ts';
import { runLeftoverScenario, type LeftoverRun } from '../../test-support/leftover-child-process-run.ts';
import { checkoutWorkspace } from '../../test-support/test-workspace.ts';

const worker: IntegrationExecution = {
    assignmentPolicy: 'case-count-balanced',
    dispatchPolicy: 'dynamic-lease',
    hedging: { mode: 'off' },
    hostProcess: { kind: 'direct' },
    maxConcurrency: 1,
    maxWorkers: 1,
    processModel: 'worker-pool',
    scheduling: 'serial',
    workDistribution: { mode: 'case' },
    workerLifecycle: 'reuse'
};
const executions: readonly IntegrationExecution[] = [
    { processModel: 'supervised-process', scheduling: 'serial', maxConcurrency: 1 },
    worker,
    { ...worker, hostProcess: { kind: 'child', nodeArguments: [] } }
];
const { table } = createTestFacade({ resources: { workspace: checkoutWorkspace } });

function verdictOf(run: LeftoverRun, title: string): string | null {
    return run.result
        .perTest
        .find(function hasTitle({ id }) {
            return id.title === title;
        })
        ?.verdict ?? null;
}

export const testNode = suite('leftover child processes', [
    table({
        title: 'fail their own test and leave the next test running under',
        cases: executions,
        caseTitle: executionTitle,
        async test(scope) {
            const run = await runLeftoverScenario(scope.resources.workspace, 'finishes', scope.parameters);
            scope.cleanup(run.stopSurvivors);
            scope.assert.equal(run.started, 1);
            scope.assert.deepEqual(await run.survivors(), []);
            scope.assert.equal(verdictOf(run, 'finishes'), 'runtime-policy');
            scope.assert.equal(verdictOf(run, 'passes afterwards'), 'pass');
            scope.assert.partialDeepEqual<unknown, unknown>(run.result.runnerErrors[0]?.cause, {
                capability: 'async-leak',
                leak: 'child-process',
                terminated: true
            });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'end with a worker that exceeds its hard timeout under',
        cases: executions.flatMap(function withScenarios(execution) {
            return [ 'hangs', 'hangs with a resource' ].map(function toCase(title) {
                return { execution, title };
            });
        }),
        caseTitle({ execution, title }) {
            return `${executionTitle(execution)}: ${title}`;
        },
        async test(scope) {
            const { execution, title } = scope.parameters;
            const run = await runLeftoverScenario(scope.resources.workspace, title, execution);
            scope.cleanup(run.stopSurvivors);
            scope.assert.equal(run.started, 1);
            scope.assert.equal(verdictOf(run, title), 'crashed');
            scope.assert.deepEqual(await run.survivors(), []);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'may outlive their test but not the worker when detached under',
        cases: executions,
        caseTitle: executionTitle,
        async test(scope) {
            const run = await runLeftoverScenario(scope.resources.workspace, 'detaches', scope.parameters);
            scope.cleanup(run.stopSurvivors);
            scope.assert.equal(run.started, 1);
            scope.assert.equal(verdictOf(run, 'detaches'), 'pass');
            scope.assert.deepEqual(await run.survivors(), []);
            return scope.assert.collect();
        }
    })
]);
