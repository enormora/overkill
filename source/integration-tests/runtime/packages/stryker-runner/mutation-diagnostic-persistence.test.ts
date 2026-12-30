import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { table, suite, test } from '@overkill-dev/test';

import { MutantRunStatus, DryRunStatus, TestStatus } from '@stryker-mutator/api/test-runner';

import {
    createMutationDiagnosticFixture,
    readMutationDiagnosticDocuments,
    createMutationDiagnosticFailure,
    assertMutationDiagnosticDocuments,
    assertMutationDiagnosticCheckpoint,
    createMutationTranscriptFixture
} from '../../../../test-support/mutation-diagnostic-fixture.ts';
import { captureRejectedError, errorSummary } from '../../../../test-support/captured-error.ts';
import { withMutationDiagnosticPersistence } from '../../../../packages/stryker-runner/mutation-diagnostic-persistence.ts';
import { mutationDiagnosticEvidence } from '../../../../packages/stryker-runner/mutation-diagnostic-evidence.ts';
import type { RunExecutionReply } from '../../../../packages/run/run.entry-point.ts';

const persistenceFailure = 'Mutation diagnostic persistence failed: Error: ' +
    'Project store has evidence without storage accounting. Select a fresh runtimeStateDir.';

export const testNode = suite('mutation diagnostic persistence', [
    table({
        title: 'leaves excluded successful invocations unwritten',
        cases: [ 'off', 'failures' ] as const,
        caseTitle(mode) {
            return mode;
        },
        async test(scope) {
            const mode = scope.parameters;

            const fixture = await createMutationDiagnosticFixture(scope.cleanup, mode);
            const result = await withMutationDiagnosticPersistence(
                fixture.context,
                { kind: 'dry' },
                fixture.budget,
                async function (diagnostics) {
                    diagnostics.record(fixture.reply);
                    return {
                        status: DryRunStatus.Complete,
                        tests: [ { id: 'case', name: 'case', status: TestStatus.Success, timeSpentMs: 1 } ]
                    };
                }
            );
            scope.assert.equal(result.status, DryRunStatus.Complete);
            scope.assert.deepEqual(await readdir(fixture.directory), []);
            return scope.assert.collect();
        }
    }),
    test('off leaves failed invocations unwritten', async function (scope) {
        const fixture = await createMutationDiagnosticFixture(scope.cleanup, 'off');
        await withMutationDiagnosticPersistence(
            fixture.context,
            { kind: 'mutant', mutant: 'm' },
            fixture.budget,
            async function (diagnostics) {
                diagnostics.record(fixture.reply);
                return { status: MutantRunStatus.Killed, killedBy: [], failureMessage: 'failure', nrOfTests: 1 };
            }
        );
        scope.assert.deepEqual(await readdir(fixture.directory), []);
        return scope.assert.collect();
    }),
    test(
        'all preserves bounded captured evidence and unique invocation identity for repeated mutants',
        async function (scope) {
            const fixture = await createMutationDiagnosticFixture(scope.cleanup, 'all');
            for (const mutant of [ '../mutant', '../mutant' ]) {
                await withMutationDiagnosticPersistence(
                    fixture.context,
                    { kind: 'mutant', mutant },
                    fixture.budget,
                    async function (diagnostics) {
                        diagnostics.record(fixture.reply);
                        return { status: MutantRunStatus.Survived, nrOfTests: 3 };
                    }
                );
            }
            const documents = await readMutationDiagnosticDocuments(fixture.context);
            scope.assert(assertMutationDiagnosticDocuments, fixture.context, documents);
            return scope.assert.collect();
        }
    ),
    test('failures includes a completed dry run with failed tests', async function (scope) {
        const fixture = await createMutationDiagnosticFixture(scope.cleanup, 'failures');
        await withMutationDiagnosticPersistence(
            fixture.context,
            { kind: 'dry' },
            fixture.budget,
            async function (diagnostics) {
                diagnostics.record(fixture.reply);
                return {
                    status: DryRunStatus.Complete,
                    tests: [ {
                        id: 'case',
                        name: 'case',
                        status: TestStatus.Failed,
                        timeSpentMs: 1,
                        failureMessage: 'failure'
                    } ]
                };
            }
        );
        const documents = await readMutationDiagnosticDocuments(fixture.context);
        scope.assert.equal(documents.length, 1);
        return scope.assert.collect();
    }),
    test('retains native failures from lifecycle checkpoints after a timeout', async function (scope) {
        const fixture = await createMutationDiagnosticFixture(scope.cleanup, 'failures');
        const lifecycle = await createMutationDiagnosticFailure(scope.cleanup, true);
        const reply: RunExecutionReply = {
            kind: 'timeout',
            data: lifecycle.snapshot(),
            artifacts: fixture.reply.result.artifacts
        };
        const diagnostic = mutationDiagnosticEvidence('/project', reply);
        scope.assert(assertMutationDiagnosticCheckpoint, diagnostic);
        await withMutationDiagnosticPersistence(
            fixture.context,
            { kind: 'mutant', mutant: 'm' },
            fixture.budget,
            async function (diagnostics) {
                diagnostics.record(reply);
                return { status: MutantRunStatus.Timeout, reason: 'deadline' };
            }
        );
        const documents = await readMutationDiagnosticDocuments(fixture.context);
        scope.assert.includes(documents[0] ?? '', 'body-error sentinel');
        return scope.assert.collect();
    }),
    test('write failures preserve earlier confirmed case diagnostics', async function (scope) {
        const fixture = await createMutationDiagnosticFixture(scope.cleanup, 'failures');
        await writeFile(path.join(fixture.directory, 'mutation'), 'blocked');
        const lifecycle = await createMutationDiagnosticFailure(scope.cleanup, false);
        const failure = await captureRejectedError(async function persistAfterKill() {
            await withMutationDiagnosticPersistence(
                fixture.context,
                { kind: 'mutant', mutant: 'm' },
                fixture.budget,
                async function (diagnostics) {
                    diagnostics.record({ ...fixture.reply, data: lifecycle.snapshot() });
                    return { status: MutantRunStatus.Killed, killedBy: [], failureMessage: 'failure', nrOfTests: 1 };
                }
            );
        });
        scope.assert.equal(errorSummary(failure), persistenceFailure);
        scope.assert.includes(failure?.message ?? '', 'body-error sentinel');
        return scope.assert.collect();
    }),
    table({
        title: 'preserves mutation evidence when persistence fails',
        cases: [
            {
                result: { status: DryRunStatus.Error, errorMessage: 'infrastructure sentinel' },
                evidence: 'infrastructure sentinel'
            },
            {
                result: { status: MutantRunStatus.Timeout, reason: 'timeout sentinel' },
                evidence: 'timeout sentinel'
            }
        ] as const,
        caseTitle({ result }) {
            return result.status;
        },
        async test(scope) {
            const { result, evidence } = scope.parameters;

            const fixture = await createMutationDiagnosticFixture(scope.cleanup, 'failures');
            await writeFile(path.join(fixture.directory, 'mutation'), 'blocked');
            await scope.assert.rejects(async function failedDelivery() {
                await withMutationDiagnosticPersistence(
                    fixture.context,
                    { kind: 'dry' },
                    fixture.budget,
                    async function () {
                        return result;
                    }
                );
            }, { message: `${persistenceFailure}\n${evidence}\n` });
            return scope.assert.collect();
        }
    }),
    test('retains execution errors without inventing case attribution', async function (scope) {
        const fixture = await createMutationDiagnosticFixture(scope.cleanup, 'failures');
        await scope.assert.rejects(async function failedCollection() {
            await withMutationDiagnosticPersistence(
                fixture.context,
                { kind: 'dry' },
                fixture.budget,
                async function () {
                    throw new Error('collection sentinel');
                }
            );
        }, { message: 'collection sentinel' });
        const documents = await readMutationDiagnosticDocuments(fixture.context);
        scope.assert.includes(documents[0] ?? '', 'collection sentinel');
        return scope.assert.collect();
    }),
    test(
        'copies delivered file-backed transcripts before publishing their durable reference',
        async function (scope) {
            const fixture = await createMutationTranscriptFixture(scope.cleanup);

            await withMutationDiagnosticPersistence(
                fixture.context,
                { kind: 'dry' },
                fixture.budget,
                async function (diagnostics) {
                    diagnostics.record(fixture.reply);
                    return { status: DryRunStatus.Complete, tests: [] };
                }
            );
            await rm(path.join(fixture.directory, 'transcript.bin'));
            const campaignDirectory = path.join(await fixture.context.resolveDirectory(), fixture.context.campaign);
            const invocations = await readdir(campaignDirectory);
            const directory = path.join(campaignDirectory, invocations[0] ?? 'missing');
            scope.assert.equal(await readFile(path.join(directory, 'files', '0.bin'), 'utf8'), 'recorded transcript');
            scope.assert.includes(await readFile(path.join(directory, 'diagnostics.json'), 'utf8'), 'files/0.bin');
            return scope.assert.collect();
        }
    ),
    test('all leaves an invocation without available evidence unwritten', async function (scope) {
        const fixture = await createMutationDiagnosticFixture(scope.cleanup, 'all');
        await withMutationDiagnosticPersistence(
            fixture.context,
            { kind: 'mutant', mutant: 'm' },
            fixture.budget,
            async function (diagnostics) {
                diagnostics.record(fixture.empty);
                return { status: MutantRunStatus.Survived, nrOfTests: 3 };
            }
        );
        scope.assert.deepEqual(await readdir(fixture.directory), []);
        return scope.assert.collect();
    })
]);
