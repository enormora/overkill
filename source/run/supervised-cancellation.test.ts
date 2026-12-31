import { table, suite } from '@overkill-dev/test';

import { createUnitRunOrchestrator } from '../test-support/create-deterministic-run-orchestrator.ts';
import { createFakeSupervisedChildProcess } from '../test-support/fake-supervised-child-process.ts';
import { fakeWorkerPoolRuntimeDependencies } from '../test-support/worker-pool-runtime-fixtures.ts';
import { defaultRunConfig, defaultRunRequest, defaultMicrotestProfile } from '../test-support/run-command-factory.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import type { RunResult as EngineRunResult } from './run-engine-primitives.ts';
import { createSupervisedRunCommand } from './run-isolated-command.ts';
import { runSupervisedCommand } from './supervised-run.ts';
import { SupervisedCollectionError, supervisedCancellationMessage } from './run-errors.ts';

const metadata = { definitionLocations: [ { kind: 'unknown' } ] } as const;
const file = 'source/integration-tests/runtime/fixtures/passing.test.ts';
const command = {
    config: defaultRunConfig(),
    cwd: '/project',
    engine: { kind: 'default' },
    request: defaultRunRequest({ paths: [ file ] })
} as const;
const phasesBeforeCollection = [ 'startup', 'collection' ] as const;
const phasesAfterCollection = [ 'resolution', 'active', 'draining', 'completed' ] as const;
type Phase = typeof phasesAfterCollection[number] | typeof phasesBeforeCollection[number];

async function cancelAt(phase: Phase): Promise<EngineRunResult> {
    const controller = new AbortController();
    const resolved = await createUnitRunOrchestrator().resolve(command);
    if (resolved.plan.kind !== 'supervised') {
        throw new Error('Expected supervised fixture collection.');
    }
    const { collectedPlan } = resolved.plan;
    const result = runResultFactory.build({
        perTest: resolved.facts.cases.map(function completedCase(testCase) {
            return { id: testCase.id, workId: testCase.workId, verdict: 'pass' };
        }),
        status: 'passed'
    });
    const child = createFakeSupervisedChildProcess({
        collect() {
            if (phase === 'collection') {
                controller.abort();
            }
            return { collectedPlan, runnerErrors: [] };
        },
        run(context) {
            const [ testCase ] = resolved.facts.cases;
            if (testCase === undefined) {
                throw new Error('Expected a selected fixture case.');
            }
            if (phase === 'active') {
                context.emitMessage({
                    kind: 'event',
                    event: {
                        kind: 'test-start',
                        attempt: 0,
                        case: testCase.id,
                        workId: testCase.workId,
                        definitionLocations: metadata.definitionLocations,
                        suitePath: []
                    }
                });
                controller.abort();
            }
            context.emitMessage({ kind: 'result', result });
            if (phase === 'draining') {
                controller.abort();
            }
            context.emitExit();
        }
    });
    const completion = await runSupervisedCommand(
        createSupervisedRunCommand(command, defaultMicrotestProfile(), [ {
            file,
            fileSet: null,
            href: `virtual:${file}`,
            path: file
        } ], { projectRoot: '/project', source: { kind: 'configured-files' }, normalization: null }),
        {
            ...fakeWorkerPoolRuntimeDependencies(),
            async startSupervisedChild() {
                if (phase === 'startup') {
                    controller.abort();
                }
                return child;
            }
        },
        async function resolveCollectedRun() {
            if (phase === 'resolution') {
                controller.abort();
            }
            return resolved;
        },
        {
            record: null,
            coverage: null,
            signal: controller.signal,
            timing: null,
            async finalizeResult(_run, completed) {
                return completed;
            }
        }
    );
    controller.abort();
    return completion;
}

export const testNode = suite('supervised invocation cancellation', [
    table({
        title: 'rejects the run when cancelled before collection completes',
        cases: phasesBeforeCollection,
        caseTitle: String,
        async test(scope) {
            await scope.assert.rejects(async function cancelCollection() {
                return await cancelAt(scope.parameters);
            }, { type: SupervisedCollectionError });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'respects child completion when cancelled after collection',
        cases: phasesAfterCollection,
        caseTitle: String,
        async test(scope) {
            const phase = scope.parameters;

            const result = await cancelAt(phase);
            scope.assert.equal(result.status, phase === 'completed' ? 'passed' : 'failed');
            scope.assert.deepEqual(
                result.runnerErrors.map(function cancellationDiagnostic(error) {
                    return { message: error.message, attribution: error.attributedTo, subtype: error.subtype };
                }),
                phase === 'completed' ? [] : [ {
                    message: supervisedCancellationMessage,
                    attribution: null,
                    subtype: 'crash'
                } ]
            );
            scope.assert.equal(result.summary.crashed, phase === 'active' ? 1 : 0);
            return scope.assert.collect();
        }
    })
]);
