import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { workIdentityKey } from '../../../test-backbone/identity.ts';
import { compareRuns, inspectRun } from '../../../packages/run/run.entry-point.ts';
import { execute } from '../../../test-support/history-cli-fixture.ts';
import { integrationSdkCli } from '../../../test-support/integration-sdk.ts';
import { executeOverkillCommand, type CommandOutput } from '../../../test-support/overkill-command-fixture.ts';
import { comparisonWork } from '../../../test-support/run-comparison-fixture.ts';

type UnavailableRun = { readonly runtimeStateDir: string; readonly afterId: string; readonly reason: string; };

async function executeHistory(cwd: string, command: readonly string[]): Promise<CommandOutput> {
    return await executeOverkillCommand([ 'history', ...command ], { cwd });
}

export const assertRetainedRetry = defineCompositeAssertion({
    name: 'retained retry',
    async assert(check, runtimeStateDir: string) {
        const retained = await inspectRun({
            runtimeStateDir,
            runId: 'after',
            query: {
                work: [ comparisonWork.recovery ],
                attempts: [],
                failures: [],
                sections: [ 'diagnostics' ],
                limit: 100,
                maxBytes: 32_768,
                cursor: null
            }
        });
        if (retained.kind !== 'detailed') {
            throw new Error('Expected interrupted evidence with a result.');
        }
        const attempts = retained.entries.flatMap(function observation(entry) {
            return entry.kind === 'attempt' && entry.owner.kind === 'work'
                ? [ [ entry.owner.attempt, entry.verdict ] ]
                : [];
        });
        return check.group([
            check.deepEqual(
                attempts,
                [
                    [ 0, 'fail' ],
                    [ 1, 'pass' ]
                ]
            )
        ]);
    }
});

export const assertPartialComparison = defineCompositeAssertion({
    name: 'partial comparison',
    assert(check, compared: Awaited<ReturnType<typeof compareRuns>>) {
        const { failedVariant, unfinished } = comparisonWork;
        if (compared.kind !== 'compared') {
            throw new Error('Expected comparable runs.');
        }
        return check.group([
            check.equal(
                compared
                    .conditions
                    .find(function selectionDifference(entry) {
                        return entry.field === 'selectedIdentities';
                    })
                    ?.kind,
                'changed'
            ),
            check.equal(
                compared
                    .oneSided
                    .find(function isFailedVariant(entry) {
                        return workIdentityKey(entry.workId) === workIdentityKey(failedVariant);
                    })
                    ?.side,
                'before'
            ),
            check.deepEqual(
                compared.unfinished.map(function unfinishedState(entry) {
                    return [ entry.workId, entry.after.kind ];
                }),
                [
                    [ unfinished, 'unfinished' ]
                ]
            )
        ]);
    }
});

export const assertInterruptedInspection = defineCompositeAssertion({
    name: 'interrupted inspection',
    async assert(check, cwd: string, runtimeStateDir: string) {
        const shown = await executeHistory(cwd, [ 'show', 'interrupted' ]);
        return check.group([
            check.partialDeepEqual(await inspectRun({ runtimeStateDir, runId: 'interrupted' }), {
                kind: 'detailed',
                recordKind: 'single',
                status: 'interrupted'
            }),
            check.deepEqual([ shown.code, shown.stderr ], [ 0, '' ]),
            check.includes(shown.stdout, 'Historical run interrupted (single) interrupted'),
            check.includes(shown.stdout, 'No result was recorded.')
        ]);
    }
});

export const assertHistoricalComparison = defineCompositeAssertion({
    name: 'historical comparison',
    async assert(check, cwd: string, runtimeStateDir: string) {
        const { code, stdout, stderr } = await execute(process.execPath, [
            integrationSdkCli,
            'history',
            'compare',
            'before',
            'after'
        ], { cwd });
        const { regression, recovery, failedVariant, passingVariant, runtimeVariant, workloadVariant, unfinished } =
            comparisonWork;
        const missingRows = [
            `Newly failing: ${workIdentityKey(regression)} pass -> fail`,
            `Recovered: ${workIdentityKey(recovery)} fail -> pass`,
            `Only observed before: ${workIdentityKey(failedVariant)} fail`,
            `Only observed after: ${workIdentityKey(passingVariant)} pass`,
            `Only observed before: ${workIdentityKey(runtimeVariant)} fail`,
            `Only observed after: ${workIdentityKey(workloadVariant)} pass`,
            `Unfinished: ${workIdentityKey(unfinished)} pass -> unfinished`
        ]
            .filter(function isMissing(row) {
                return !stdout.includes(row);
            });
        return check.group([
            check.partialDeepEqual(
                await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'after' }),
                { kind: 'compared' }
            ),
            check.deepEqual([ code, stderr ], [ 0, '' ]),
            check.true(
                stdout.includes('Newly failing 1, recovered 1, other transitions 2, one-sided 4, unfinished 1')
            ),
            check.true(stdout.includes('After after (single, interrupted)')),
            check.true(stdout.includes('Condition seed:')),
            check.deepEqual(missingRows, [])
        ]);
    }
});

export const assertMergedComparison = defineCompositeAssertion({
    name: 'merged comparison',
    async assert(check, cwd: string, runtimeStateDir: string) {
        const comparison = await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'merged' });
        const output = await executeHistory(cwd, [ 'compare', 'before', 'merged' ]);
        return check.group([
            check.partialDeepEqual(comparison, { kind: 'compared', after: { recordKind: 'merged' } }),
            check.equal(output.code, 0),
            check.includes(
                output.stdout,
                'After merged (merged, interrupted, conditions include merged reference facts)'
            )
        ]);
    }
});

export const assertUnavailableComparison = defineCompositeAssertion({
    name: 'unavailable comparison',
    async assert(check, cwd: string, { runtimeStateDir, afterId, reason }: UnavailableRun) {
        const compared = await compareRuns({ runtimeStateDir, beforeId: 'before', afterId });
        const output = await executeHistory(cwd, [ 'compare', 'before', afterId ]);
        return check.group([
            check.deepEqual<unknown, unknown>(compared, {
                kind: 'unavailable',
                sides: [ { side: 'after', runId: afterId, reason } ]
            }),
            check.deepEqual([ output.code, output.stdout ], [ 2, '' ]),
            check.includes(output.stderr, `detailed result unavailable (${reason})`)
        ]);
    }
});
