import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { table, suite, test } from '@overkill-dev/test';

import { createFakeSupervisedChildProcess } from '../test-support/fake-supervised-child-process.ts';
import { fakeWorkerPoolRuntimeDependencies } from '../test-support/worker-pool-runtime-fixtures.ts';
import { createUnitRunOrchestrator } from '../test-support/create-deterministic-run-orchestrator.ts';
import { defaultRunConfig, defaultRunRequest, defaultMicrotestProfile } from '../test-support/run-command-factory.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import type { RunResult } from '../packages/engine/engine.entry-point.ts';
import { createSupervisedRunCommand } from './run-isolated-command.ts';
import { runSupervisedCommand } from './supervised-run.ts';

const metadata = { definitionLocations: [ { kind: 'unknown' } ] } as const;
const file = 'source/integration-tests/runtime/fixtures/passing.test.ts';
const profile = defaultMicrotestProfile();
const command = {
    config: defaultRunConfig(),
    cwd: '/project',
    engine: { kind: 'default' },
    request: defaultRunRequest({ paths: [ file ] })
} as const;
const supervisedCommand = createSupervisedRunCommand(command, profile, [ {
    file,
    fileSet: null,
    href: `virtual:${file}`,
    path: file
} ], { projectRoot: '/project', source: { kind: 'configured-files' }, normalization: null });
const collectionError = {
    attributedTo: null,
    attributedToAttempt: null,
    attributedToWork: null,
    cause: null,
    diagnostics: [],
    message: 'Collection failed before planning.',
    subtype: 'loader'
} as const;
const reportedPhases = [ 'active-attempt', 'missing-results', 'collection-error' ] as const;
type Phase = typeof reportedPhases[number] | 'before-collection' | 'collection-timing';

async function executeProtocolPhase(phase: Phase): Promise<RunResult> {
    const resolved = await createUnitRunOrchestrator().resolve(command);
    if (resolved.plan.kind === 'local') {
        throw new Error('Expected a supervised plan.');
    }
    const { collectedPlan } = resolved.plan;
    const result = runResultFactory.build({
        perTest: resolved.facts.cases.map(function completedCase(testCase) {
            return { id: testCase.id, workId: testCase.workId, verdict: 'pass' };
        }),
        status: 'passed'
    });
    const firstCase = result.perTest[0]?.id ?? { file, params: null, suite: [], title: 'missing' };
    const child = createFakeSupervisedChildProcess({
        collect(input) {
            if (phase === 'before-collection') {
                input.emitMessage({ kind: 'result', result });
            } else if (phase === 'collection-error') {
                input.emitMessage({ kind: 'event', event: { kind: 'runner-error', error: collectionError } });
            } else if (phase === 'collection-timing') {
                input.emitMessage({
                    kind: 'timing',
                    span: {
                        kind: 'collection.import',
                        durationMicroseconds: 1,
                        label: null,
                        processId: null,
                        resource: null,
                        startOffsetMicroseconds: null,
                        startTimeUnixMicroseconds: 0,
                        status: 'success',
                        workerId: null
                    }
                });
            }
            return { collectedPlan, runnerErrors: [] };
        },
        run(context) {
            if (phase === 'active-attempt') {
                context.emitMessage({
                    kind: 'event',
                    event: {
                        kind: 'test-start',
                        attempt: 0,
                        case: firstCase,
                        workId: {
                            familyVariant: null,
                            case: firstCase,
                            runtimes: [],
                            workload: null
                        },
                        definitionLocations: metadata.definitionLocations,
                        suitePath: []
                    }
                });
            }
            context.emitMessage({
                kind: 'result',
                result: phase === 'missing-results' ? { ...result, perTest: [] } : result
            });
            context.emitExit();
        }
    });
    return await runSupervisedCommand(
        supervisedCommand,
        {
            ...fakeWorkerPoolRuntimeDependencies(),
            async startSupervisedChild() {
                return child;
            }
        },
        async function resolveCollectedRun() {
            return resolved;
        },
        {
            record: null,
            coverage: null,
            signal: null,
            timing: null,
            async finalizeResult(_run, completed) {
                return completed;
            }
        }
    );
}

const protocolFailure = defineCompositeAssertion({
    name: 'attributes protocol violations to the correct phase',
    assert(check, completed: Awaited<ReturnType<typeof executeProtocolPhase>>, phase: typeof reportedPhases[number]) {
        const error = completed.runnerErrors[0];
        if (error === undefined) {
            return check.defined(error);
        }
        const failure = check.group([
            check.equal(completed.status, 'failed'),
            check.equal(error.subtype, phase === 'collection-error' ? 'loader' : 'runtime-policy'),
            check.equal(error.attributedTo, null)
        ]);
        return phase === 'active-attempt'
            ? check.group([ failure, check.equal(completed.perTest[0]?.verdict, 'crashed') ])
            : failure;
    }
});
export const testNode = suite('supervised child protocol order', [
    test('rejects results sent before collection', async function (scope) {
        await scope.assert.rejects(async function rejectPrematureResult() {
            return await executeProtocolPhase('before-collection');
        }, { message: 'Invalid supervised child IPC lifecycle.' });
        return scope.assert.collect();
    }),
    table({
        title: 'validates messages during each protocol phase',
        cases: reportedPhases,
        caseTitle(phase) {
            return phase;
        },
        async test(scope) {
            const phase = scope.parameters;
            scope.assert(protocolFailure, await executeProtocolPhase(phase), phase);

            return scope.assert.collect();
        }
    }),
    test('collection timings remain valid when parent timing collection is absent', async function (scope) {
        const completed = await executeProtocolPhase('collection-timing');
        scope.assert(
            defineCompositeAssertion({
                name: 'collection timings remain valid when parent timing collection is absent',
                assert(check) {
                    return check.group([
                        check.equal(completed.status, 'passed'),
                        check.deepEqual(completed.runnerErrors, [])
                    ]);
                }
            })
        );
        return scope.assert.collect();
    })
]);
