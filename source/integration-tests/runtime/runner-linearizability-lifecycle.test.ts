import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { table, suite } from '@overkill-dev/test';
import type { RunnerResult } from '../../packages/run/run.entry-point.ts';

import { integrationSdkEntryPoint } from '../../test-support/integration-sdk.ts';
import { replayProject, writeReplayCase } from '../../test-support/replay-project-fixture.ts';
import { replayWitnessPropertyUrl, replayWitnessRunner } from '../../test-support/replay-witness-fixture.ts';
import { stallTestThread } from './support/stall-test-thread.ts';

const linearizabilityUrl = integrationSdkEntryPoint('linearizability/linearizability.entry-point').href;

const drainedLinearizabilityLanes = defineCompositeAssertion({
    name: 'drained linearizability lanes',
    assert(check, result: RunnerResult) {
        return check.group([
            check.equal(result.summary.crashed, 0),
            check.false(JSON.stringify(result).includes('cleanup before drain')),
            check.false(JSON.stringify(result).includes('admitted after cancellation'))
        ]);
    }
});

const interruptions = [ 'cancellation', 'permission', 'control' ] as const;

const reportedInterruption = defineCompositeAssertion({
    name: 'reported interruption',
    assert(check, result: RunnerResult, reason: typeof interruptions[number]) {
        if (reason === 'control') {
            return check.annotated(JSON.stringify(result)).equal(result.summary.inconclusive, 1);
        }
        if (reason === 'permission') {
            return check.true(result.runnerErrors.some(function permission(error) {
                return error.subtype === 'permission';
            }));
        }
        return check.group([
            check.equal(result.summary.failed, 1),
            check.includes(JSON.stringify(result.perTest), 'timeout')
        ]);
    }
});

export const testNode = suite('linearizability supervision', [
    table({
        title: 'drains cooperative lanes on interruption',
        cases: interruptions,
        caseTitle(reason) {
            return reason;
        },
        async test({ cleanup, assert, parameters: reason }) {
            const project = await replayProject(cleanup, {
                testFamily: 'property',
                files: { include: [ 'case.test.ts' ] },
                execution: { processModel: 'supervised-process', scheduling: 'serial' },
                property: { newTrials: 1, maxAutomaticEdges: 0, maxExhaustiveValues: 0 },
                timeouts: {
                    collectionMilliseconds: 30_000,
                    softMilliseconds: reason === 'cancellation' ? 200 : 5000,
                    hardMilliseconds: 10_000
                }
            });
            await writeReplayCase(
                project,
                `
                import {linearizability} from ${JSON.stringify(linearizabilityUrl)};
                import {gen, property} from ${JSON.stringify(replayWitnessPropertyUrl)};
                export const testNode = property({title: 'cooperative lanes',
                    generator: gen.tuple(gen.tuple(gen.constant(1), gen.constant(3)), gen.tuple(gen.constant(2))),
                    test: linearizability({
                        create(sample) {
                            const state = {drained: false, stop: sample.inconclusive};
                            sample.cleanup(() => { if (!state.drained) throw new Error('cleanup before drain'); });
                            return state;
                        },
                        async run(operation, state, signal) {
                            if (operation === 3) throw new Error('admitted after cancellation');
                            if (operation === 2 && '${reason}' !== 'cancellation') {
                                if ('${reason}' === 'control') state.stop('stop lanes');
                                throw Object.assign(new Error('denied operation'), {code: 'ERR_ACCESS_DENIED'});
                            }
                            try {
                                await new Promise((resolve, reject) => {
                                    signal.addEventListener('abort', () => reject(signal.reason), {once: true});
                                });
                            } finally { state.drained = true; }
                        },
                        model: {initial: () => 0, transition: state => ({kind: 'enabled', state})}, maxWork: 100
                    })});
            `
            );
            const result = await replayWitnessRunner.run(project.command);

            assert(drainedLinearizabilityLanes, result);
            assert(reportedInterruption, result, reason);

            return assert.collect();
        }
    }),
    table({
        title: 'supervises unfinished lane operations',
        cases: [ false, true ],
        caseTitle(blocking) {
            return blocking ? 'blocking' : 'unsettled';
        },
        async test(scope) {
            const blocking = scope.parameters;

            const project = await replayProject(scope.cleanup, {
                testFamily: 'property',
                files: { include: [ 'case.test.ts' ] },
                execution: { processModel: 'supervised-process', scheduling: 'serial' },
                property: { newTrials: 1, maxAutomaticEdges: 0, maxExhaustiveValues: 0 },
                timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 100, hardMilliseconds: 1000 }
            });
            await writeReplayCase(
                project,
                `
                import {linearizability} from ${JSON.stringify(linearizabilityUrl)};
                import {gen, property} from ${JSON.stringify(replayWitnessPropertyUrl)};
                export const testNode = property({title: 'uncooperative lane',
                    generator: gen.tuple(gen.tuple(gen.constant(1))),
                    test: linearizability({create: () => null,
                        run() { ${blocking ? stallTestThread(null) : 'return new Promise(() => {});'} },
                        model: {initial: () => 0, transition: state => ({kind: 'enabled', state})},
                        maxWork: 100})});
            `
            );
            const result = await replayWitnessRunner.run(project.command);
            scope.assert.equal(result.summary.passed, 0);
            scope.assert.equal(result.summary.inconclusive, 0);
            scope.assert.equal(result.perTest.length, 1);
            scope.assert.equal(result.summary.crashed, 1);
            scope.assert.includes(JSON.stringify(result.runnerErrors), 'hard-timeout');
            return scope.assert.collect();
        }
    })
]);
