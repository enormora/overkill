import { inspect } from 'node:util';
import { table, suite, test } from '@overkill-dev/test';

import { MutantRunStatus, type MutantRunResult } from '@stryker-mutator/api/test-runner';

import { inspectedMutationCase } from '../../test-support/inspected-mutation-case.ts';
import { mutationCoverageFixture } from '../../test-support/mutation-coverage-fixture.ts';
import { runResultFactory } from '../../test-support/run-result-factory.ts';
import {
    workIdentityKey,
    type PerTestResult,
    type RunExecutionFailure,
    type RunExecutionReply
} from '../run/run.entry-point.ts';
import { expiredMutantResult, mutantExecutionResult } from './mutation-results.ts';
import { mutationLifecycleDataSchema } from './mutation-catalog.ts';
import type { MutationInvocationExpectation } from './mutation-observation.ts';

const root = '/project';
const bodyFailure = {
    kind: 'body-error',
    error: { name: 'Error', message: 'earlier body sentinel', stack: null, thrown: null }
} as const;
const timeoutFailure = { kind: 'timeout', deadlineMilliseconds: 1, elapsedMilliseconds: 2 } as const;
const cleanupFailure = {
    kind: 'cleanup-error',
    error: { name: 'Error', message: 'cleanup sentinel', stack: null, thrown: null }
} as const;

type MutationResultFixture = {
    readonly reply: Extract<RunExecutionReply, { readonly kind: 'result'; }>;
    readonly expectation: Extract<MutationInvocationExpectation, { readonly kind: 'mutant'; }>;
};

function mutationInvocation(outcomes: readonly Exclude<PerTestResult['outcome'], null>[]): MutationResultFixture {
    const { reply, baseline } = mutationCoverageFixture('off');
    const perTest = reply.result.perTest.map(function caseOutcome(result, index): PerTestResult {
        const outcome = outcomes[index] ?? { kind: 'pass' };
        return {
            ...result,
            outcome,
            verdict: outcome.kind,
            attempts: [ { ...result.attempts[0], outcome, verdict: outcome.kind } ]
        };
    });
    return {
        reply: { ...reply, result: { ...reply.result, perTest } },
        expectation: {
            kind: 'mutant',
            baseline,
            selected: baseline.catalog.map(function identity(entry) {
                return entry.id;
            }),
            disableBail: true
        } as const
    };
}

function inspectedFirstCase(reply: MutationResultFixture['reply']): string {
    const [ first ] = reply.result.perTest;
    if (first === undefined) {
        throw new Error('Missing mutation case.');
    }
    return inspectedMutationCase(first, []);
}

function diagnostic(result: Readonly<MutantRunResult>): string {
    if (result.status === MutantRunStatus.Error) {
        return result.errorMessage;
    }
    if (result.status === MutantRunStatus.Timeout) {
        return result.reason ?? '';
    }
    throw new Error(`Expected an error or timeout, received ${result.status}.`);
}

type HitLimitFailures = {
    readonly direct: RunExecutionFailure;
    readonly valid: readonly RunExecutionFailure[];
    readonly invalid: readonly RunExecutionFailure[];
};

function hitLimitFailures(): HitLimitFailures {
    const guard = new Error('Stryker: Hit count limit reached (1)');
    const direct: RunExecutionFailure = {
        kind: 'error',
        name: 'Error',
        message: guard.message,
        cause: null,
        stack: null
    };
    const { runnerErrors } = runResultFactory.build({ runnerErrors: [ { subtype: 'loader', cause: guard } ] });
    const [ loaderError ] = runnerErrors;
    if (loaderError === undefined) {
        throw new Error('Missing loader error fixture.');
    }
    const loader: RunExecutionFailure = { ...direct, kind: 'collection-error', errors: [ loaderError ] };
    const invalid: readonly RunExecutionFailure[] = [
        { ...direct, cause: new Error('cleanup sentinel') },
        { ...direct, kind: 'config-error' },
        { ...direct, name: 'TypeError' },
        {
            ...direct,
            name: 'AggregateError',
            cause: { cause: guard, errors: [ guard, new Error('cleanup sentinel') ] }
        },
        { ...direct, message: 'Execution and lifecycle disposal failed.', cause: guard },
        { ...loader, errors: [ loaderError, { ...loaderError, cause: new Error('loader sentinel') } ] }
    ];
    return { direct, valid: [ direct, loader ], invalid };
}

export const testNode = suite('mutation result precedence', [
    table({
        title: 'native case timeout preserves independent cancellation',
        cases: [ false, true ],
        caseTitle: String,
        test(scope) {
            const cancelled = scope.parameters;

            const { reply, expectation } = mutationInvocation([]);
            const { runnerErrors } = runResultFactory.build({
                runnerErrors: [
                    { subtype: 'crash', message: 'case hard timeout', cause: { termination: 'hard-timeout' } },
                    ...cancelled
                        ? [ {
                            subtype: 'crash' as const,
                            message: 'independent cancellation sentinel',
                            cause: { termination: 'cancelled' }
                        } ]
                        : []
                ]
            });
            const result = mutantExecutionResult(root, {
                ...reply,
                result: { ...reply.result, runnerErrors },
                deadlineExceeded: false
            }, expectation);
            scope.assert.equal(result.status, cancelled ? 'error' : 'timeout');
            scope.assert.equal(
                result.status === MutantRunStatus.Error ? result.errorMessage : null,
                cancelled ? 'independent cancellation sentinel' : null
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'retains earlier kills alongside timeout and cleanup errors',
        cases: [ false, true ],
        caseTitle: String,
        test(scope) {
            const { reply, expectation } = mutationInvocation([
                { kind: 'fail', failures: [ bodyFailure ] },
                {
                    kind: 'fail',
                    failures: scope.parameters ? [ timeoutFailure, cleanupFailure ] : [ timeoutFailure ]
                }
            ]);
            const result = mutantExecutionResult(root, reply, expectation);
            scope.assert.equal(result.status, scope.parameters ? 'error' : 'timeout');
            const cases = reply.result.perTest.slice(0, 2).map(function inspectedCase(testCase) {
                return inspectedMutationCase(testCase, []);
            });
            const headline = scope.parameters ? [] : [ 'Mutant exceeded its deadline, hit limit, or test timeout.' ];
            scope.assert.equal(diagnostic(result), [ ...headline, ...cases ].join('\n'));
            return scope.assert.collect();
        }
    }),
    test('retains a body failure when the same case times out during cleanup', function (scope) {
        const { reply, expectation } = mutationInvocation([ {
            kind: 'fail',
            failures: [ bodyFailure, timeoutFailure ]
        } ]);
        const result = mutantExecutionResult(root, reply, expectation);
        scope.assert.equal(result.status, 'timeout');
        scope.assert.equal(
            diagnostic(result),
            `Mutant exceeded its deadline, hit limit, or test timeout.\n${inspectedFirstCase(reply)}`
        );
        return scope.assert.collect();
    }),
    test('retains native failures when lifecycle observations are incomplete', function (scope) {
        const { reply, expectation } = mutationInvocation([ { kind: 'fail', failures: [ bodyFailure ] } ]);
        const data = mutationLifecycleDataSchema.parse(reply.data);
        const result = mutantExecutionResult(root, { ...reply, data: { ...data, completed: [] } }, expectation);
        scope.assert.equal(result.status, 'error');
        scope.assert.equal(
            diagnostic(result),
            `Execution did not deliver complete case lifecycle observations.\n${inspectedFirstCase(reply)}`
        );
        return scope.assert.collect();
    }),
    test('retains earlier failures when later case identities cannot be canonicalized', function (scope) {
        const { reply, expectation } = mutationInvocation([ { kind: 'fail', failures: [ bodyFailure ] } ]);
        const perTest = reply.result.perTest.map(function invalidLaterIdentity(result, index) {
            const workId = index === 1
                ? { ...result.workId, case: { ...result.id, file: '../outside.test.ts' } }
                : result.workId;
            return { ...result, id: workId.case, workId };
        });
        const result = mutantExecutionResult(root, { ...reply, result: { ...reply.result, perTest } }, expectation);
        scope.assert.equal(result.status, 'error');
        const message = diagnostic(result);
        const deliveredCases = perTest.map(function deliveredCase({ workId, outcome, attempts }) {
            return `${workIdentityKey(workId)}: ${inspect({ outcome, attempts }, { depth: 6 })}`;
        });
        scope.assert.equal(message.split('\n', 1)[0], 'Error: Test identity escapes the mutation sandbox.');
        scope.assert.equal(message.slice(message.indexOf('\n[') + 1), deliveredCases.join('\n'));
        return scope.assert.collect();
    }),
    test(
        'retains an infrastructure failure and a kill despite deadline and hit-limit expiry',
        function (scope) {
            const { reply, expectation } = mutationInvocation([ { kind: 'fail', failures: [ bodyFailure ] } ]);
            const data = mutationLifecycleDataSchema.parse(reply.data);
            const { runnerErrors } = runResultFactory.build({
                runnerErrors: [ { subtype: 'reporter', message: 'delivery sentinel' } ]
            });
            const result = mutantExecutionResult(root, {
                ...reply,
                deadlineExceeded: true,
                data: { ...data, hitLimitExceeded: true },
                result: { ...reply.result, runnerErrors }
            }, expectation);
            scope.assert.equal(result.status, 'error');
            scope.assert.equal(diagnostic(result), `delivery sentinel\n${inspectedFirstCase(reply)}`);
            return scope.assert.collect();
        }
    ),
    table({
        title: 'retains killing diagnostics when invocation expires',
        cases: [ false, true ],
        caseTitle: String,
        test(scope) {
            const exceeded = scope.parameters;

            const { reply, expectation } = mutationInvocation([ { kind: 'fail', failures: [ bodyFailure ] } ]);
            const data = mutationLifecycleDataSchema.parse(reply.data);
            const result = mutantExecutionResult(root, {
                ...reply,
                deadlineExceeded: !exceeded,
                data: { ...data, hitLimitExceeded: exceeded }
            }, expectation);
            scope.assert.equal(result.status, 'timeout');
            scope.assert.equal(
                diagnostic(result),
                `Mutant exceeded its deadline, hit limit, or test timeout.\n${inspectedFirstCase(reply)}`
            );
            return scope.assert.collect();
        }
    }),
    test('requires a pure tracked hit-limit guard to classify a failure as timeout', function (scope) {
        const { reply, expectation } = mutationInvocation([]);
        const data = { ...mutationLifecycleDataSchema.parse(reply.data), hitLimitExceeded: true };
        const { direct, valid, invalid } = hitLimitFailures();
        function classify(failure: RunExecutionFailure): MutantRunResult {
            return mutantExecutionResult(root, { artifacts: [], kind: 'failure', data, failure }, expectation);
        }
        const validReasons = valid.map(function classifyReason(failure) {
            const result = classify(failure);
            return result.status === MutantRunStatus.Timeout ? result.reason : result.status;
        });
        scope.assert.deepEqual(validReasons, [ 'Mutant exceeded its hit limit.', 'Mutant exceeded its hit limit.' ]);
        const invalidStatuses = new Set(invalid.map(function classifyStatus(failure) {
            return classify(failure).status;
        }));
        scope.assert.deepEqual(invalidStatuses, new Set([ MutantRunStatus.Error ]));
        scope.assert.equal(
            mutantExecutionResult(root, { artifacts: [], kind: 'failure', data: null, failure: direct }, expectation)
                .status,
            'error'
        );
        return scope.assert.collect();
    }),
    test('preserves terminal diagnostics when the outer invocation deadline expires', function (scope) {
        const error: MutantRunResult = { status: MutantRunStatus.Error, errorMessage: 'infrastructure sentinel' };
        const timeout: MutantRunResult = { status: MutantRunStatus.Timeout, reason: 'timeout sentinel' };
        scope.assert.deepEqual(expiredMutantResult(error), error);
        scope.assert.deepEqual(expiredMutantResult(timeout), timeout);
        const killed = expiredMutantResult({
            status: MutantRunStatus.Killed,
            killedBy: [ 'case' ],
            nrOfTests: 1,
            failureMessage: 'earlier body sentinel'
        });
        scope.assert.equal(killed.status, 'timeout');
        scope.assert.equal(
            diagnostic(killed),
            'Mutant invocation exceeded its deadline.\nearlier body sentinel'
        );
        for (const completed of [ null, { status: MutantRunStatus.Survived, nrOfTests: 1 } ] as const) {
            scope.assert.deepEqual(expiredMutantResult(completed), {
                status: MutantRunStatus.Timeout,
                reason: 'Mutant invocation exceeded its deadline.'
            });
        }
        return scope.assert.collect();
    })
]);
