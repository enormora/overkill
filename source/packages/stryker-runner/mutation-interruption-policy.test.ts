import { table, suite } from '@overkill-dev/test';

import { MutantRunStatus } from '@stryker-mutator/api/test-runner';

import { mutationCoverageFixture } from '../../test-support/mutation-coverage-fixture.ts';
import { createMutationEvidenceFixture } from '../../test-support/mutation-evidence-fixture.ts';

import { mutationLifecycleDataSchema } from './mutation-catalog.ts';
import { interruptedMutantResult, hitLimitCollectionResult } from './mutation-interrupted-result.ts';

export const testNode = suite('interrupted mutation adapter replies', [
    table({
        title: 'requires eligible killing evidence for interrupted bail',
        cases: [ false, true ],
        caseTitle: String,
        async test(scope) {
            const confirmedKill = scope.parameters;

            const fixture = await createMutationEvidenceFixture(scope.cleanup, false);
            if (confirmedKill) {
                await fixture.record(fixture.failed, []);
            }
            const data = { ...mutationLifecycleDataSchema.parse(fixture.lifecycle.snapshot()), bailed: true };
            const result = interruptedMutantResult(
                '/project',
                { kind: 'timeout', artifacts: [], data },
                { ...fixture.expectation, disableBail: false },
                mutationLifecycleDataSchema.safeParse(data)
            );
            scope.assert.equal(result.status, confirmedKill ? MutantRunStatus.Timeout : MutantRunStatus.Error);
            scope.assert.deepEqual(
                result.status === MutantRunStatus.Error ? result.errorMessage.split('\n') : [],
                confirmedKill ? [] : [
                    'Execution stopped without a confirmed eligible failure.',
                    'Mutant invocation exceeded its deadline.'
                ]
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'converts only empty loader hit-limit failures to timeouts',
        cases: [ 'loader', 'runtime' ],
        caseTitle(kind) {
            return kind;
        },
        test(scope) {
            const kind = scope.parameters;

            const { baseline, reply } = mutationCoverageFixture('off');
            const data = {
                ...mutationLifecycleDataSchema.parse(reply.data),
                catalog: [],
                selected: [],
                completed: [],
                hitLimitExceeded: true
            };
            const guarded = {
                ...reply,
                data,
                result: {
                    ...reply.result,
                    perTest: [],
                    runnerErrors: [ {
                        subtype: kind === 'loader' ? 'loader' as const : 'runtime-policy' as const,
                        attributedTo: null,
                        attributedToWork: null,
                        attributedToAttempt: null,
                        cause: new Error('Stryker: Hit count limit reached (1)'),
                        message: 'guard',
                        diagnostics: []
                    } ]
                }
            };
            const result = hitLimitCollectionResult('/project', guarded, data, {
                kind: 'mutant',
                baseline,
                selected: [],
                disableBail: true
            });
            scope.assert.deepEqual<unknown, unknown>(
                { result },
                {
                    result: kind === 'loader'
                        ? { status: MutantRunStatus.Timeout, reason: 'Mutant exceeded its hit limit.' }
                        : null
                }
            );
            return scope.assert.collect();
        }
    })
]);
