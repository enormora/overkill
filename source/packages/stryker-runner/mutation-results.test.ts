import { table, suite, test } from '@overkill-dev/test';

import { z } from 'zod/v4';
import { TestStatus, DryRunStatus, MutantRunStatus } from '@stryker-mutator/api/test-runner';

import { runResultFactory } from '../../test-support/run-result-factory.ts';

import {
    workIdentityKey,
    type PerTestResult,
    type RunnerError,
    type RunExecutionReply
} from '../run/run.entry-point.ts';
import { mutantExecutionResult } from './mutation-results.ts';
import { dryMutationResult } from './dry-run-results.ts';
import type { MutationInvocationExpectation } from './mutation-observation.ts';
import { campaignBaselineSchema, mutationLifecycleDataSchema } from './mutation-catalog.ts';

type ResultReply = Extract<RunExecutionReply, { readonly kind: 'result'; }>;
const root = '/project';

function mutantExpectation(
    reply: ResultReply
): Extract<MutationInvocationExpectation, { readonly kind: 'mutant'; }> {
    const data = mutationLifecycleDataSchema.parse(reply.data);
    return {
        kind: 'mutant' as const,
        baseline: campaignBaselineSchema.parse({
            catalog: data.catalog,
            coverage: data.coverage,
            coverageAnalysis: 'perTest',
            testFiles: null
        }),
        selected: data.selected,
        disableBail: true
    };
}

function firstTestResult(result: ResultReply['result']): PerTestResult {
    const first = result.perTest[0];
    if (first === undefined) {
        throw new Error('Missing native test fixture.');
    }
    return first;
}

function failedReply(
    errors: readonly RunnerError[],
    hitLimitExceeded: boolean,
    deadlineExceeded: boolean
): ResultReply {
    const result = runResultFactory.build({ perTest: [ { outcome: { kind: 'fail' } } ], runnerErrors: errors });
    const first = result.perTest[0];
    if (first === undefined) {
        throw new Error('Missing native test fixture.');
    }
    const id = workIdentityKey(first.workId);
    return {
        kind: 'result',
        result: { ...result, summary: { ...result.summary, planned: 1 } },
        deadlineExceeded,
        data: z.json().parse({
            catalog: [ {
                id,
                work: first.workId,
                annotations: { ownership: [], tags: [] },
                controls: { capture: null, duplicateExecution: null, timeoutMilliseconds: null },
                skipReason: null
            } ],
            selected: [ id ],
            completed: [ id ],
            bailed: false,
            caseFailures: [],
            infrastructureErrors: [],
            coverage: { static: {}, perTest: {} },
            hitLimitExceeded
        })
    };
}

function includeIntentionalSkip(reply: ResultReply): ResultReply {
    const skipped = runResultFactory
        .build({
            perTest: [ {
                id: { ...firstTestResult(reply.result).id, title: 'intentionally skipped' },
                outcome: { kind: 'skip', reason: 'intentional' }
            } ]
        })
        .perTest[0];
    const data = mutationLifecycleDataSchema.parse(reply.data);
    const entry = data.catalog[0];
    if (skipped === undefined || entry === undefined) {
        throw new Error('Missing native skipped test fixture.');
    }
    const id = workIdentityKey(skipped.workId);
    return {
        ...reply,
        result: {
            ...reply.result,
            summary: { ...reply.result.summary, planned: 2 },
            perTest: [ ...reply.result.perTest, skipped ]
        },
        data: {
            ...data,
            catalog: [ ...data.catalog, { ...entry, id, work: skipped.workId, skipReason: 'intentional' } ],
            selected: [ ...data.selected, id ],
            completed: [ ...data.completed, id ]
        }
    };
}

function originAliasReply(): ResultReply {
    const reply = failedReply([], false, false);
    const first = firstTestResult(reply.result);
    const work = { ...first.workId, case: { ...first.id, file: 'nested/../case.test.ts' } };
    const data = mutationLifecycleDataSchema.parse(reply.data);
    const id = '["case.test.ts",["root"],"passes",null]';
    return {
        ...reply,
        result: { ...reply.result, perTest: [ { ...first, id: work.case, workId: work } ] },
        data: {
            ...data,
            catalog: data.catalog.map(function canonicalEntry(entry) {
                return { ...entry, id, work: { ...work, case: { ...work.case, file: 'case.test.ts' } } };
            }),
            selected: [ id ],
            completed: [ id ],
            coverage: { static: {}, perTest: { [id]: { mutant: 1 } } }
        }
    };
}

export const testNode = suite('Stryker result ownership', [
    table({
        title: 'rejects malformed completed mutation lifecycle',
        cases: [ { description: 'null', input: null }, { description: 'empty record', input: {} } ],
        caseTitle({ description }) {
            return description;
        },
        test(scope) {
            const data = scope.parameters.input;

            const original = failedReply([], false, false);
            const result = mutantExecutionResult(root, { ...original, data }, mutantExpectation(original));
            scope.assert.equal(result.status, MutantRunStatus.Error);
            if (result.status !== MutantRunStatus.Error) {
                throw new Error('Expected invalid lifecycle evidence.');
            }
            scope.assert.equal(result.errorMessage.split('\n', 1)[0], 'Invalid mutation lifecycle data.');
            return scope.assert.collect();
        }
    }),
    test('classifies a hit limit reached before collection as a timeout', function (scope) {
        const original = failedReply(
            runResultFactory
                .build({
                    runnerErrors: [ { subtype: 'loader', cause: new Error('Stryker: Hit count limit reached (1)') } ]
                })
                .runnerErrors,
            true,
            false
        );
        const data = mutationLifecycleDataSchema.parse(original.data);
        const reply = {
            ...original,
            result: { ...original.result, perTest: [] },
            data: { ...data, catalog: [], selected: [], completed: [] }
        };
        const result = mutantExecutionResult(root, reply, mutantExpectation(original));
        scope.assert.deepEqual<unknown, unknown>(result, {
            status: MutantRunStatus.Timeout,
            reason: 'Mutant exceeded its hit limit.'
        });
        return scope.assert.collect();
    }),
    test('matches result aliases to canonical coverage owners and killing IDs', function (scope) {
        const reply = originAliasReply();
        const dry = dryMutationResult(root, reply, 'perTest', { kind: 'dry', baseline: null, testFiles: null }).result;
        const mutant = mutantExecutionResult(root, reply, mutantExpectation(reply));
        if (
            dry.status !== DryRunStatus.Complete || mutant.status !== MutantRunStatus.Killed ||
            dry.mutantCoverage === undefined
        ) {
            throw new Error('Expected canonical identity agreement across coverage and native results.');
        }
        scope.assert.deepEqual(
            dry.tests.map(function canonicalTest(testResult) {
                return { id: testResult.id, file: testResult.fileName };
            }),
            [ { id: '["case.test.ts",["root"],"passes",null]', file: 'case.test.ts' } ]
        );
        scope.assert.deepEqual(mutant.killedBy, [ '["case.test.ts",["root"],"passes",null]' ]);
        scope.assert.deepEqual(dry.mutantCoverage, {
            static: {},
            perTest: {
                '["case.test.ts",["root"],"passes",null]': { mutant: 1 }
            }
        });
        return scope.assert.collect();
    }),
    test('excludes intentional skips from the number of executed mutant tests', function (scope) {
        const reply = includeIntentionalSkip(failedReply([], false, false));
        const mutant = mutantExecutionResult(root, reply, mutantExpectation(reply));
        const dry = dryMutationResult(root, reply, 'off', { kind: 'dry', baseline: null, testFiles: null }).result;
        if (mutant.status !== MutantRunStatus.Killed || dry.status !== DryRunStatus.Complete) {
            throw new Error('Expected a confirmed kill and complete dry run.');
        }
        scope.assert.equal(mutant.nrOfTests, 1);
        scope.assert.equal(mutant.killedBy.length, 1);
        scope.assert.equal(dry.tests[1]?.status, TestStatus.Skipped);
        return scope.assert.collect();
    }),
    test('preserves lifecycle failures when instrumentation also exceeded its hit limit', function (scope) {
        const reply = failedReply([], true, false);
        const result = mutantExecutionResult(root, {
            artifacts: [],
            kind: 'failure',
            data: reply.data,
            failure: {
                kind: 'error',
                name: 'Error',
                message: 'Eligible test catalog changed under mutation.',
                cause: null,
                stack: null
            }
        }, mutantExpectation(reply));
        scope.assert.deepEqual(result, {
            status: MutantRunStatus.Error,
            errorMessage: 'Eligible test catalog changed under mutation.'
        });
        return scope.assert.collect();
    }),
    test(
        'reports a confirmed assertion kill with its structural identity and actual count',
        function (scope) {
            const reply = failedReply([], false, false);
            const result = mutantExecutionResult(root, reply, mutantExpectation(reply));
            if (result.status !== MutantRunStatus.Killed) {
                throw new Error('Expected a confirmed kill.');
            }
            scope.assert.equal(result.nrOfTests, 1);
            scope.assert.deepEqual(
                result.killedBy,
                reply.result.perTest.map(function (testCase) {
                    return workIdentityKey(testCase.workId);
                })
            );
            return scope.assert.collect();
        }
    ),
    test('keeps infrastructure errors ahead of kills and expired deadlines', function (scope) {
        const errors = runResultFactory
            .build({ runnerErrors: [ { subtype: 'reporter', message: 'delivery failed' } ] })
            .runnerErrors;
        const result = mutantExecutionResult(
            root,
            failedReply(errors, true, true),
            mutantExpectation(failedReply(errors, true, true))
        );
        scope.assert.equal(result.status, 'error');
        if (result.status !== MutantRunStatus.Error) {
            throw new Error('Expected an infrastructure error.');
        }
        const lines = result.errorMessage.split('\n');
        scope.assert.deepEqual(lines.slice(0, 2), [ 'delivery failed', '[null,["root"],"passes",null]: {' ]);
        scope.assert.true(lines.includes("        kind: 'assertion'"));
        return scope.assert.collect();
    }),
    test('keeps tracked hit limits and deadlines ahead of kills', function (scope) {
        const actual =
            mutantExecutionResult(root, failedReply([], true, false), mutantExpectation(failedReply([], true, false)))
                .status;
        scope.assert.equal(
            actual,
            'timeout'
        );
        const actual2 =
            mutantExecutionResult(root, failedReply([], false, true), mutantExpectation(failedReply([], false, true)))
                .status;
        scope.assert.equal(
            actual2,
            'timeout'
        );
        return scope.assert.collect();
    }),
    test('rejects cleanup failures even when the case also timed out', function (scope) {
        const reply = failedReply([], false, false);
        const first = reply.result.perTest[0];
        if (first === undefined) {
            throw new Error('Missing native test fixture.');
        }
        const outcome: PerTestResult['outcome'] = {
            kind: 'fail',
            failures: [
                { kind: 'timeout', deadlineMilliseconds: 1, elapsedMilliseconds: 2 },
                {
                    kind: 'cleanup-error',
                    error: { name: 'Error', message: 'cleanup failed', stack: null, thrown: null }
                }
            ]
        };
        const result = mutantExecutionResult(root, {
            ...reply,
            result: {
                ...reply.result,
                perTest: [ {
                    ...first,
                    outcome,
                    attempts: [ { ...first.attempts[0], outcome } ]
                } ]
            }
        }, mutantExpectation(reply));
        scope.assert.equal(result.status, 'error');
        return scope.assert.collect();
    }),
    test('requires child-local lifecycle observations before reporting a kill', function (scope) {
        const reply = failedReply([], false, false);
        const data = z.looseObject({ completed: z.array(z.string()) }).parse(reply.data);
        const result = mutantExecutionResult(
            root,
            { ...reply, data: z.json().parse({ ...data, completed: [] }) },
            mutantExpectation(reply)
        );
        scope.assert.equal(result.status, 'error');
        return scope.assert.collect();
    }),
    test('reports failed baseline tests without discarding their stable dry-run identity', function (scope) {
        const reply = failedReply([], false, false);
        const { result } = dryMutationResult(root, reply, 'off', { kind: 'dry', baseline: null, testFiles: null });
        if (result.status !== DryRunStatus.Complete) {
            throw new Error('Expected a complete dry run.');
        }
        const first = firstTestResult(reply.result);
        scope.assert.equal(result.tests[0]?.status, TestStatus.Failed);
        scope.assert.equal(result.tests[0]?.id, workIdentityKey(first.workId));
        scope.assert.equal(Object.hasOwn(result, 'mutantCoverage'), false);
        return scope.assert.collect();
    })
]);
