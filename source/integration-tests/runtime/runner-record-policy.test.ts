import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
    defineCompositeAssertion,
    type CompositeCheckBuilder,
    type CompositeAssertionReturn
} from '@overkill-dev/test/assert';

import { table, suite, test } from '@overkill-dev/test';

import { z } from 'zod';
import { currentRunRecordVersion } from '../../run-record-header.ts';
import { createHistory, normalizeConfig, type SingleRunRecord } from '../../packages/run/run.entry-point.ts';
import {
    executeCheckoutOverkillBinary,
    executeCheckoutOverkillCommand
} from '../../test-support/overkill-command-fixture.ts';
import {
    createRecordedProject,
    type ExecutionMode,
    prepareRecordedOutcome,
    readRecordedProjectRecords
} from './support/recorded-project.ts';
import { readOrdinaryBriefRun } from './support/ordinary-brief-run.ts';

async function readSingleRunRecords(directory: string): Promise<readonly SingleRunRecord[]> {
    return await readRecordedProjectRecords(directory) as readonly SingleRunRecord[];
}

const assertCompletedRecord = defineCompositeAssertion({
    name: 'completed record',
    async assert(check, directory: string) {
        const records = await readSingleRunRecords(directory);
        const [ record ] = records;
        if (record === undefined) {
            return check.group([ check.equal(records.length, 1), check.defined(record) ]);
        }
        const { facts } = record;
        if (facts === null) {
            throw new Error('Completed execution requires run facts.');
        }
        return check.group([
            check.equal(records.length, 1),
            check.equal(record.status, 'completed'),
            check.equal(record.result?.status, 'passed'),
            check.equal(facts.execution.runRecords.persist, true),
            check.deepEqual(facts.execution.runRecords.reasons, [ 'request' ]),
            check.equal(record.request.record, true)
        ]);
    }
});

async function executeRunCommand(
    directory: string,
    args: readonly string[],
    mode: ExecutionMode | 'binary'
): Promise<number> {
    const argumentsWithProfile = [ ...args, '--profile', 'tests' ];
    const result = mode === 'binary'
        ? await executeCheckoutOverkillBinary(argumentsWithProfile, { cwd: directory }, 60_000)
        : await executeCheckoutOverkillCommand(argumentsWithProfile, { cwd: directory });
    if (result.code !== 0 && result.code !== 1) {
        const diagnostic = (result.stdout + result.stderr).trim();
        throw new Error(diagnostic.length === 0 ? `Unexpected command exit code ${result.code}` : diagnostic);
    }
    return result.code;
}

const assertLastFailedRecords = defineCompositeAssertion({
    name: 'last failed records',
    async assert(check, directory: string) {
        const summary = z.object({ planned: z.number() });
        const result = z.object({ planStatus: z.string(), summary });
        const resultSchema = z.object({ result });
        const retained = await readRecordedProjectRecords(directory);
        const records = retained.map(function parseRecord(record) {
            return resultSchema.parse(record);
        });
        return check.group([
            check.equal(records.length, 3),
            check.equal(
                records
                    .filter(function empty(record) {
                        return record.result.planStatus === 'empty-selection';
                    })
                    .length,
                1
            ),
            check.deepEqual(
                records
                    .map(function planned(record) {
                        return record.result.summary.planned;
                    })
                    .toSorted(function ascending(left, right) {
                        return left - right;
                    }),
                [ 0, 1, 1 ]
            )
        ]);
    }
});

const sharedSelectionChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    empty: SingleRunRecord,
    executed: SingleRunRecord
): CompositeAssertionReturn<'assert'> {
    if (empty.facts === null) {
        return check.defined(empty.facts);
    }
    if (executed.facts === null) {
        return check.defined(executed.facts);
    }
    if (
        empty.facts.reproducibility.selectedIdentities === null
    ) {
        return check.defined(empty.facts.reproducibility.selectedIdentities);
    }
    if (
        executed.facts.reproducibility.selectedIdentities === null
    ) {
        return check.defined(executed.facts.reproducibility.selectedIdentities);
    }
    return check.group([
        check.deepEqual(empty.facts.reproducibility.selectedIdentities, executed.identities),
        check.deepEqual(executed.facts.reproducibility.selectedIdentities, executed.identities)
    ]);
};

const shardSelectionChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    empty: SingleRunRecord,
    executed: SingleRunRecord
): CompositeAssertionReturn<'assert'> {
    const initialChecks = check.group([
        check.equal(empty.version, currentRunRecordVersion),
        check.equal(executed.version, currentRunRecordVersion)
    ]);
    if (empty.replayPlan === null) {
        return check.group([ initialChecks, check.defined(empty.replayPlan) ]);
    }

    if (executed.replayPlan === null) {
        return check.group([ initialChecks, check.defined(executed.replayPlan) ]);
    }
    return check.group([
        initialChecks,
        check.defined(executed.replayPlan),
        sharedSelectionChecks(check.annotated('shared selection'), empty, executed),
        check.notEqual(empty.id, executed.id),
        check.notEqual(empty.request.shard.index, executed.request.shard.index),
        check.deepEqual(empty.request.selection, executed.request.selection),
        check.equal(executed.replayPlan.discoveredFiles[0]?.cases.length, 1),
        check.deepEqual(empty.replayPlan.discoveredFiles, executed.replayPlan.discoveredFiles)
    ]);
};

const shardOutcomeChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    record: SingleRunRecord,
    status: 'failed' | 'passed',
    planned: number
): CompositeAssertionReturn<'assert'> {
    if (record.facts === null) {
        return check.defined(record.facts);
    }
    if (record.result === null) {
        return check.defined(record.result);
    }
    return check.group([
        check.deepEqual(
            {
                recordStatus: record.status,
                resultStatus: record.result.status,
                identities: record.identities.length,
                reasons: record.facts.execution.runRecords.reasons,
                seed: record.seed
            },
            { recordStatus: 'completed', resultStatus: status, identities: planned, reasons: [ 'merge' ], seed: '42' }
        )
    ]);
};

const assertShardRecords = defineCompositeAssertion({
    name: 'shard records',
    async assert(check, directory: string) {
        const records = await readSingleRunRecords(directory);
        const shards = records.filter(function mergeInput(record) {
            return record.request.recordForMerge;
        });
        const empty = shards.find(function emptyShard(record) {
            return record.result?.planStatus === 'empty-shard';
        });
        if (empty === undefined) {
            return check.defined(empty);
        }
        const executed = shards.find(function executedShard(record) {
            return record.result?.perTest.length === 1;
        });

        if (executed === undefined) {
            return check.group([ check.defined(executed) ]);
        }
        return check.group([
            check.defined(executed),
            check.deepEqual({ records: records.length, shards: shards.length }, { records: 3, shards: 2 }),
            shardOutcomeChecks(check.annotated('shard outcome'), empty, 'passed', 0),
            shardOutcomeChecks(check.annotated('shard outcome'), executed, 'failed', 1),
            shardSelectionChecks(
                check.annotated('shard selection'),
                empty,
                executed
            )
        ]);
    }
});

async function readHistorySnapshot(directory: string): Promise<string> {
    return await readFile(path.join(directory, '.overkill', 'history', 'index.json'), 'utf8');
}

const assertShardExitCodes = defineCompositeAssertion({
    name: 'shard exit codes',
    async assert(check, directory: string, mode: ExecutionMode) {
        const exitCodes = await Array.fromAsync([ '1/2', '2/2' ], async function runShard(shard) {
            return await executeRunCommand(directory, [
                'run',
                '--shard',
                shard,
                '--seed',
                '42',
                '--title',
                'persisted',
                '--record-for-merge'
            ], mode);
        });
        return check.group([ check.deepEqual(
            exitCodes.toSorted(function ascending(left, right) {
                return left - right;
            }),
            [ 0, 1 ]
        ) ]);
    }
});

const assertRetainedHistory = defineCompositeAssertion({
    name: 'retained history',
    async assert(check, directory: string) {
        const history = createHistory({ projectRoot: directory, config: normalizeConfig({}) });
        const repaired = await history.compact();
        const listed = await history.list();
        const pruning = await history.prune({ dryRun: true });
        return check.group([
            check.deepEqual(
                { rebuilt: repaired.rebuiltRunCount, summaries: listed.length, pruned: pruning.paths },
                { rebuilt: 1, summaries: 1, pruned: [] }
            )
        ]);
    }
});

const persistedLastFailedSelection = defineCompositeAssertion({
    name: 'persisted last failed selection',
    async assert(check, lastFailedExecutionDirectory: string, mode: ExecutionMode) {
        return check.group([
            check.equal(await executeRunCommand(lastFailedExecutionDirectory, [ 'run', '--last-failed' ], mode), 0),
            check.equal(await executeRunCommand(lastFailedExecutionDirectory, [ 'run', '--last-failed' ], mode), 0)
        ]);
    }
});

export const testNode = suite(
    'run recording across execution boundaries',
    [
        test('brief diagnostics keep ordinary microtest recording and telemetry compact', async function (scope) {
            const { artifacts, files, inspection, output, precise, processUsage, runId } = await readOrdinaryBriefRun();
            scope.assert.includes(output, 'occurrences=2');
            scope.assert.includes(output, 'selected=6 completed=6 unfinished=0');
            scope.assert.partialDeepEqual(inspection, { kind: 'compact', detailAvailability: 'not-recorded' });
            const retainedFiles = files.map(function describeCheckout(file) {
                return file.replace(/^checkouts\/[a-f0-9]{64}$/u, 'checkouts/<checkout>');
            });
            scope.assert.deepEqual(retainedFiles, [
                'active-runs',
                'checkouts',
                'checkouts/<checkout>',
                'history',
                'history/index.json',
                'project-id',
                'runs',
                `runs/${runId}.json`,
                'storage-admission',
                'storage-admission/ledger.sqlite'
            ]);
            scope.assert.deepEqual(
                { artifacts, processUsage, precise },
                { artifacts: [], processUsage: null, precise: null }
            );
            return scope.assert.collect();
        }),
        table({
            title: 'records run outcomes and last-failed selections',
            cases: ([ 'in-process', 'supervised-process', 'worker-pool' ] as const).flatMap(
                function executionMode(mode) {
                    return { caseDescription: mode, mode };
                }
            ),
            caseTitle(row) {
                return row.caseDescription;
            },
            async test({ assert, cleanup, parameters: { mode } }) {
                const recordedExecutionDirectory = await createRecordedProject(cleanup, mode);
                assert.equal(await executeRunCommand(recordedExecutionDirectory, [ 'run', '--record' ], 'binary'), 0);
                await assert(assertCompletedRecord, recordedExecutionDirectory);
                const lastFailedExecutionDirectory = await createRecordedProject(cleanup, mode);
                const changeOutcome = await prepareRecordedOutcome(
                    lastFailedExecutionDirectory,
                    mode === 'in-process',
                    false
                );
                assert.equal(await executeRunCommand(lastFailedExecutionDirectory, [ 'run', '--record' ], mode), 1);
                await changeOutcome(true);
                await assert(persistedLastFailedSelection, lastFailedExecutionDirectory, mode);
                await assert(assertLastFailedRecords, lastFailedExecutionDirectory);

                return assert.collect();
            }
        }),
        table({
            title: 'persists merge inputs without publishing shard history',
            cases: ([ 'in-process', 'supervised-process', 'worker-pool' ] as const).flatMap(
                function executionMode(mode) {
                    return { mode };
                }
            ),
            caseTitle({ mode }) {
                return [ mode ].map(String).join(', ');
            },
            async test({ assert, cleanup, parameters: { mode } }) {
                const shardExecutionDirectory = await createRecordedProject(cleanup, mode);
                const changeOutcome = await prepareRecordedOutcome(
                    shardExecutionDirectory,
                    mode === 'in-process',
                    true
                );
                assert.equal(await executeRunCommand(shardExecutionDirectory, [ 'run', '--record' ], mode), 0);
                const shardExecutionBefore = await readHistorySnapshot(shardExecutionDirectory);
                await changeOutcome(false);
                await assert(assertShardExitCodes, shardExecutionDirectory, mode);
                await assert(assertShardRecords, shardExecutionDirectory);
                assert.equal(await readHistorySnapshot(shardExecutionDirectory), shardExecutionBefore);
                await assert(assertRetainedHistory, shardExecutionDirectory);

                return assert.collect();
            }
        })
    ]
);
