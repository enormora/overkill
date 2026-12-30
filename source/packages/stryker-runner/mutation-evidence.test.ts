import { table, suite, test } from '@overkill-dev/test';

import { MutantRunStatus, type MutantRunResult } from '@stryker-mutator/api/test-runner';
import type { JsonValue } from 'type-fest';

import { inspectedMutationCase } from '../../test-support/inspected-mutation-case.ts';
import { createMutationEvidenceFixture } from '../../test-support/mutation-evidence-fixture.ts';
import { runResultFactory } from '../../test-support/run-result-factory.ts';
import { workIdentityKey, type RunnerError } from '../run/run.entry-point.ts';
import { mutationLifecycleDataSchema } from './mutation-catalog.ts';
import { mutantExecutionResult } from './mutation-results.ts';

const root = '/project';

function diagnostic(result: Readonly<MutantRunResult>): string {
    if (result.status === MutantRunStatus.Error) {
        return result.errorMessage;
    }
    if (result.status === MutantRunStatus.Timeout) {
        return result.reason ?? '';
    }
    throw new Error(`Expected error or timeout, received ${result.status}.`);
}

export const testNode = suite('mutation failure evidence', [
    table({
        title: 'retains completed case failures across reply kinds',
        cases: [ 'failure', 'timeout' ],
        caseTitle(kind) {
            return kind;
        },
        async test(scope) {
            const fixture = await createMutationEvidenceFixture(scope.cleanup, false);
            await fixture.record(fixture.failed, []);
            const data = fixture.lifecycle.snapshot();
            await fixture.lifecycle.dispose();
            const translated = mutantExecutionResult(
                root,
                scope.parameters === 'timeout' ? { kind: scope.parameters, data, artifacts: [] } : {
                    artifacts: [],
                    kind: 'failure',
                    data,
                    failure: {
                        kind: 'error',
                        name: 'Error',
                        message: 'disposal sentinel',
                        cause: null,
                        stack: null
                    }
                },
                fixture.expectation
            );
            scope.assert.equal(translated.status, scope.parameters === 'timeout' ? 'timeout' : 'error');
            const interruption = scope.parameters === 'failure'
                ? 'disposal sentinel'
                : 'Mutant invocation exceeded its deadline.';
            scope.assert.equal(
                diagnostic(translated),
                `${interruption}\n${inspectedMutationCase(fixture.failed, [])}`
            );
            return scope.assert.collect();
        }
    }),
    test('retains claimed policy errors across cumulative serial completions', async function (scope) {
        const fixture = await createMutationEvidenceFixture(scope.cleanup, false);
        const error: RunnerError = {
            subtype: 'runtime-policy',
            message: 'policy sentinel',
            diagnostics: [],
            cause: { phase: 'body' },
            attributedTo: fixture.first.id,
            attributedToWork: fixture.first.workId,
            attributedToAttempt: { index: 0 }
        };
        for (const result of fixture.passing) {
            await fixture.record(result, [ error ]);
        }
        const snapshot = mutationLifecycleDataSchema.parse(fixture.lifecycle.snapshot());
        scope.assert.deepEqual(snapshot.infrastructureErrors, []);
        scope.assert.deepEqual(
            snapshot.caseFailures,
            [ {
                id: workIdentityKey(fixture.first.workId),
                kind: 'killed',
                message: inspectedMutationCase(fixture.first, [ error ])
            } ]
        );
        return scope.assert.collect();
    }),
    test(
        'resets failure evidence for each invocation without changing earlier snapshots',
        async function (scope) {
            const fixture = await createMutationEvidenceFixture(scope.cleanup, false);
            await fixture.record(fixture.failed, []);
            const previous = mutationLifecycleDataSchema.parse(fixture.lifecycle.snapshot());
            await fixture.lifecycle.dispose();
            const next = await createMutationEvidenceFixture(scope.cleanup, false);
            const reset = mutationLifecycleDataSchema.parse(next.lifecycle.snapshot());
            scope.assert.deepEqual(
                { failures: reset.caseFailures, errors: reset.infrastructureErrors },
                { failures: [], errors: [] }
            );
            scope.assert.equal(previous.caseFailures.length, 1);
            return scope.assert.collect();
        }
    ),
    table({
        title: 'prioritizes recorded errors over interrupted timeouts',
        cases: [ 'cleanup', 'infrastructure' ],
        caseTitle(kind) {
            return kind;
        },
        async test(scope) {
            const kind = scope.parameters;

            const fixture = await createMutationEvidenceFixture(scope.cleanup, false);
            const { runnerErrors } = runResultFactory.build({
                runnerErrors: [ { subtype: 'reporter', message: 'delivery sentinel' } ]
            });
            await fixture.record(
                kind === 'infrastructure' ? fixture.first : fixture.cleanupFailed,
                kind === 'infrastructure' ? runnerErrors : []
            );
            const translated = mutantExecutionResult(
                root,
                { artifacts: [], kind: 'timeout', data: fixture.lifecycle.snapshot() },
                fixture.expectation
            );
            scope.assert.equal(translated.status, 'error');
            const error = kind === 'infrastructure'
                ? 'delivery sentinel'
                : inspectedMutationCase(fixture.cleanupFailed, []);
            scope.assert.equal(diagnostic(translated), `Mutant invocation exceeded its deadline.\n${error}`);
            return scope.assert.collect();
        }
    }),
    test('rejects malformed and unowned snapshot evidence without claiming timeout', async function (scope) {
        const fixture = await createMutationEvidenceFixture(scope.cleanup, false);
        const data = mutationLifecycleDataSchema.parse(fixture.lifecycle.snapshot());
        const id = workIdentityKey(fixture.first.workId);
        const failure = { id, kind: 'killed', message: 'case sentinel' } as const;
        const invalid: readonly JsonValue[] = [
            {},
            { ...data, bailed: true },
            { ...data, caseFailures: [ failure ] },
            { ...data, completed: [ id ], caseFailures: [ failure, failure ] },
            { ...data, completed: [ id, id ] },
            { ...data, completed: [ 'unknown' ], caseFailures: [ { ...failure, id: 'unknown' } ] },
            { ...data, completed: [ id ], caseFailures: [ { ...failure, kind: 'pass' } ] }
        ];
        for (const supplied of invalid) {
            scope.assert.equal(
                mutantExecutionResult(root, { artifacts: [], kind: 'timeout', data: supplied }, fixture.expectation)
                    .status,
                'error'
            );
        }
        scope.assert.equal(
            mutantExecutionResult(root, { artifacts: [], kind: 'timeout', data: null }, fixture.expectation).status,
            'timeout'
        );
        return scope.assert.collect();
    }),
    test(
        'requires a confirmed kill when a timeout snapshot reports an allowed bail',
        async function (scope) {
            const fixture = await createMutationEvidenceFixture(scope.cleanup, false);
            await fixture.record(fixture.failed, []);
            const data = { ...mutationLifecycleDataSchema.parse(fixture.lifecycle.snapshot()), bailed: true };
            const expectation = { ...fixture.expectation, disableBail: false };
            scope.assert.equal(
                mutantExecutionResult(root, { artifacts: [], kind: 'timeout', data }, expectation).status,
                'timeout'
            );
            scope.assert.equal(
                mutantExecutionResult(
                    root,
                    { artifacts: [], kind: 'timeout', data: { ...data, caseFailures: [] } },
                    expectation
                )
                    .status,
                'error'
            );
            return scope.assert.collect();
        }
    )
]);
