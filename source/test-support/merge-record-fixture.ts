import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
    defineCompositeAssertion,
    type CompositeAssertionReturn,
    type CompositeCheckBuilder
} from '@overkill-dev/test/assert';
import { compactHistorySchema } from '../run/compact-history-schema.ts';
import { mergeRecordSchema, mergedRecordSchema, type MergeRecord } from '../run/merge-results-schema.ts';
import { recordedRunResult } from '../run/run-record-result.ts';
import type { MergeResultsCommand, MergedRunRecord } from '../packages/run/run.entry-point.ts';
import { runtimeStatePath } from '../config/types.ts';
import { facts } from './run-record-session-fixture.ts';
import { runResultFactory } from './run-result-factory.ts';

export function mergeRecordFixture(id: string, index: number, passed: number): MergeRecord {
    const result = runResultFactory.build({});
    return mergeRecordSchema.parse({
        version: 1,
        kind: 'single',
        detail: 'detailed',
        status: 'completed',
        id,
        facts: { ...facts, reproducibility: { ...facts.reproducibility, shard: { index, total: 2 } } },
        identities: [],
        runtime: null,
        versions: { engine: null, node: '26', packages: {} },
        result: recordedRunResult({
            ...result,
            status: 'passed',
            summary: { ...result.summary, defined: 10, discovered: 8, planned: passed, passed },
            bySuite: { suite: { discovered: 8, executed: passed, planned: passed } },
            timings: {
                precise: null,
                summary: {
                    totalWallTimeMicroseconds: 10,
                    testExecutionWallTimeMicroseconds: 6,
                    runnerOverheadWallTimeMicroseconds: 4
                }
            }
        })
    });
}

export function retainPassingShardWork(records: readonly MergeRecord[]): readonly MergeRecord[] {
    const shards = records.map(function recordPassingWork(record) {
        const perTest = Array.from({ length: record.result.summary.passed }, function passingWork(_entry, index) {
            return {
                id: { file: null, params: null, suite: [], title: `${record.id} case ${index + 1}` },
                outcome: { kind: 'pass' as const }
            };
        });
        return { record, result: recordedRunResult(runResultFactory.build({ perTest })) };
    });
    const selection = shards.flatMap(function selectedAcrossShards(shard) {
        return shard.result.perTest.map(function identify(work) {
            return work.workId;
        });
    });
    return shards.map(function retainShard(shard) {
        const { record, result } = shard;
        return mergeRecordSchema.parse({
            ...record,
            facts: {
                ...record.facts,
                reproducibility: { ...record.facts.reproducibility, selectedIdentities: selection }
            },
            identities: result.perTest.map(function identify(work) {
                return work.workId;
            }),
            result: { ...record.result, perTest: result.perTest }
        });
    });
}

const recordVersionsChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    current: MergedRunRecord
): CompositeAssertionReturn<'assert'> {
    return check.group([
        check.equal(current.version, 2),
        check.true(mergedRecordSchema.safeParse({ ...current, version: 1 }).success),
        ...[ 0, 3, 4, 5 ].map(function (version) {
            return check.false(mergedRecordSchema.safeParse({ ...current, version }).success);
        })
    ]);
};

export const retainedMergedRecord = defineCompositeAssertion({
    name: 'retained',
    async assert(check, command: MergeResultsCommand, merged: MergedRunRecord) {
        const fileContents = await readFile(
            resolve(command.cwd, runtimeStatePath(command.config.runtimeStateDir), 'runs', `${merged.id}.json`),
            'utf8'
        );
        const retained = mergedRecordSchema.parse(JSON.parse(
            fileContents
        ));
        const initialChecksBeforeNextAction = check.group([
            check.deepEqual(retained, merged),
            recordVersionsChecks(check.annotated('record versions'), merged),
            check.equal(retained.status, 'completed')
        ]);
        const fileContents2 = await readFile(
            resolve(command.cwd, runtimeStatePath(command.config.runtimeStateDir), 'history', 'index.json'),
            'utf8'
        );
        const history = compactHistorySchema.parse(JSON.parse(
            fileContents2
        ));
        return check.group([
            initialChecksBeforeNextAction,
            check.equal(
                history.summaries.some(function aggregate(summary) {
                    return summary.id === merged.id && !summary.replayable;
                }),
                true
            )
        ]);
    }
});
