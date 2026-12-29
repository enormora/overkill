import path from 'node:path';
import { table, suite, test } from '@overkill-dev/test';

import { workerReplayRecord } from '../test-support/replay-record-fixture.ts';
import { createCollectedPlan, fakeWorkerRuntime } from '../test-support/worker-pool-execution-state.ts';
import { replayRecordSchema } from './replay-record-schema.ts';
import { prepareRecordedReplay } from './replay-preparation.ts';
import type { PreparedReplay, ReplayRunCommand } from './replay-types.ts';
import { readRecordedReplay } from './replay-record.ts';
import type { ReplayRunRecord } from './replay-record-types.ts';

const incompatibleInput = 'Replay input is incompatible or incomplete.';
const inconsistentRun = 'Run record identity or seed is inconsistent.';
const inconsistentWork = 'Run record contains inconsistent or duplicate work identities.';
type InvalidRecord = {
    readonly title: string;
    readonly message: string;
    readonly change: (record: ReplayRunRecord) => unknown;
};
type Placement = NonNullable<ReplayRunRecord['facts']['execution']['placementPlan']>;
function retainedRecord(): ReplayRunRecord {
    return workerReplayRecord(fakeWorkerRuntime(createCollectedPlan()), null);
}
function placementOf(record: ReplayRunRecord): Placement {
    const plan = record.facts.execution.placementPlan;
    if (plan === null) {
        throw new Error('Expected fixture placement.');
    }
    return plan;
}
function placedRecord(record: ReplayRunRecord, placementPlan: Placement | null): ReplayRunRecord {
    return { ...record, facts: { ...record.facts, execution: { ...record.facts.execution, placementPlan } } };
}
function invalidRecords(): readonly InvalidRecord[] {
    return [
        {
            title: 'selected work without admitted workers',
            message: incompatibleInput,
            change(record) {
                const { workerCount } = record.facts.execution;
                if (workerCount === null) {
                    throw new Error('Fixture requires worker capacity.');
                }
                return {
                    ...record,
                    facts: {
                        ...record.facts,
                        execution: { ...record.facts.execution, workerCount: { ...workerCount, resolved: 0 } }
                    }
                };
            }
        },
        {
            title: 'different retained run identity',
            message: inconsistentRun,
            change(record) {
                return { ...record, id: 'different' };
            }
        },
        {
            title: 'seed that differs from its request',
            message: inconsistentRun,
            change(record) {
                return { ...record, seed: '13' };
            }
        },
        {
            title: 'request seed that differs from its facts',
            message: inconsistentRun,
            change(record) {
                return { ...record, request: { ...record.request, seed: { value: '13' } } };
            }
        },
        {
            title: 'facts seed that differs from its record',
            message: inconsistentRun,
            change(record) {
                return {
                    ...record,
                    facts: { ...record.facts, reproducibility: { ...record.facts.reproducibility, seed: '13' } }
                };
            }
        },
        {
            title: 'selection missing its collected metadata',
            message: inconsistentWork,
            change(record) {
                return { ...record, identities: [] };
            }
        },
        {
            title: 'selection missing its case facts',
            message: inconsistentWork,
            change(record) {
                return { ...record, facts: { ...record.facts, cases: [] } };
            }
        },
        {
            title: 'facts belonging to different selected work',
            message: inconsistentWork,
            change(record) {
                return {
                    ...record,
                    facts: {
                        ...record.facts,
                        cases: record
                            .facts
                            .cases
                            .map(function (entry) {
                                return {
                                    ...entry,
                                    workId: { ...entry.workId, case: { ...entry.workId.case, title: 'different' } }
                                };
                            })
                    }
                };
            }
        },
        {
            title: 'collected metadata belonging to different work',
            message: inconsistentWork,
            change(record) {
                return {
                    ...record,
                    replayPlan: {
                        ...record.replayPlan,
                        files: record
                            .replayPlan
                            .files
                            .map(function (file) {
                                return {
                                    ...file,
                                    cases: file.cases.map(function (entry) {
                                        return { ...entry, title: 'different' };
                                    })
                                };
                            })
                    }
                };
            }
        },
        {
            title: 'duplicate collected case metadata',
            message: inconsistentWork,
            change(record) {
                return {
                    ...record,
                    replayPlan: {
                        ...record.replayPlan,
                        files: record
                            .replayPlan
                            .files
                            .map(function (file) {
                                return { ...file, cases: [ ...file.cases, ...file.cases ] };
                            })
                    }
                };
            }
        },
        {
            title: 'placement with duplicate selected work',
            message: incompatibleInput,
            change(record) {
                const plan = placementOf(record);
                return placedRecord(record, {
                    ...plan,
                    units: plan.units.map(function (unit) {
                        return { ...unit, work: [ unit.work[0], unit.work[0] ] };
                    })
                });
            }
        },
        {
            title: 'placement of unrelated work',
            message: incompatibleInput,
            change(record) {
                const plan = placementOf(record);
                return placedRecord(record, {
                    ...plan,
                    units: plan.units.map(function (unit) {
                        return {
                            ...unit,
                            work: [ { ...unit.work[0], case: { ...unit.work[0].case, title: 'different' } } ]
                        };
                    })
                });
            }
        },
        {
            title: 'completed dynamic run without scheduling decisions',
            message: incompatibleInput,
            change(record) {
                return { ...record, status: 'completed', result: { planStatus: 'planned', perTest: [] } };
            }
        },
        {
            title: 'scheduling decisions without placement',
            message: incompatibleInput,
            change(record) {
                const plan = placementOf(record);
                const unit = plan.units[0];
                if (unit === undefined) {
                    throw new Error('Expected fixture work.');
                }
                return {
                    ...placedRecord(record, null),
                    placementTrace: {
                        entries: [ {
                            kind: 'attempt-assigned',
                            attempt: 'attempt-1',
                            lane: 'worker-1',
                            unit: unit.id,
                            work: unit.work,
                            reason: { kind: 'initial' }
                        } ]
                    }
                };
            }
        }
    ];
}
function ignoreRead(): void {
    return undefined;
}
async function readContent(content: string | null, onRead: () => void, runId: string): Promise<ReplayRunRecord> {
    const runtime = fakeWorkerRuntime(createCollectedPlan());
    const run = runtime.resolvedRun;
    return await readRecordedReplay({
        debug: { mode: 'off', selectors: [] },
        cwd: run.cwd,
        config: { ...run.config, runtimeStateDir: '.overkill' },
        signal: null,
        diagnosticVolume: null,
        runId
    }, {
        ...runtime.dependencies,
        runtimeStateStore: {
            ...runtime.dependencies.runtimeStateStore,
            async read() {
                onRead();
                return content;
            }
        }
    });
}
async function prepareRecord(
    record: ReplayRunRecord,
    diagnosticVolume: ReplayRunCommand['diagnosticVolume']
): Promise<PreparedReplay> {
    const runtime = fakeWorkerRuntime(createCollectedPlan());
    const run = runtime.resolvedRun;
    return await prepareRecordedReplay({
        debug: { mode: 'off', selectors: [] },
        cwd: run.cwd,
        config: run.config,
        signal: null,
        diagnosticVolume,
        runId: record.id
    }, {
        ...runtime.dependencies,
        runtimeStateStore: {
            ...runtime.dependencies.runtimeStateStore,
            async read() {
                return JSON.stringify(record);
            }
        }
    });
}
export const testNode = suite('retained replay record validation', [
    test('replays baseline write records with comparisons only', async function (scope) {
        const record = retainedRecord();
        for (const mode of [ 'apply', 'bootstrap', 'diff', 'update' ] as const) {
            const prepared = await prepareRecord({
                ...record,
                request: { ...record.request, baselineUpdateMode: mode }
            }, null);
            scope.assert.equal(prepared.command.request.baselineUpdateMode, 'none');
        }
        return scope.assert.collect();
    }),
    table({
        title: 'selects the diagnostic volume of a replay',
        cases: [
            { caseDescription: 'inherited', recorded: 'unbounded', requested: null, expected: 'unbounded' },
            { caseDescription: 'expanded', recorded: 'bounded', requested: 'unbounded', expected: 'unbounded' },
            { caseDescription: 'reduced', recorded: 'unbounded', requested: 'bounded', expected: 'bounded' }
        ] as const,
        async test(scope) {
            const { recorded, requested, expected } = scope.parameters;
            const record = retainedRecord();
            const prepared = await prepareRecord({
                ...record,
                request: { ...record.request, diagnosticVolume: recorded }
            }, requested);
            scope.assert.equal(prepared.command.request.diagnosticVolume, expected);
            return scope.assert.collect();
        }
    }),
    test('rejects a saved profile that disagrees with execution facts', async function (scope) {
        const record = retainedRecord();
        await scope.assert.rejects(async function inconsistentProfile() {
            await prepareRecord({
                ...record,
                facts: { ...record.facts, execution: { ...record.facts.execution, testFamily: 'microtest' } }
            }, null);
        }, { message: 'Recorded profile and execution facts are inconsistent.' });
        return scope.assert.collect();
    }),
    test('accepts a source without placement decisions', async function (scope) {
        const record = replayRecordSchema.parse(placedRecord(retainedRecord(), null));
        scope.assert.deepEqual(await readContent(JSON.stringify(record), ignoreRead, record.id), record);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects invalid replay records',
        cases: invalidRecords(),
        caseTitle(entry) {
            return entry.title;
        },
        async test(scope) {
            const entry = scope.parameters;

            const record = retainedRecord();
            await scope.assert.rejects(async function rejectInconsistentRecord() {
                await readContent(JSON.stringify(entry.change(record)), ignoreRead, record.id);
            }, { message: entry.message });
            return scope.assert.collect();
        }
    }),
    test('accepts a consistent interrupted snapshot', async function (scope) {
        const record = retainedRecord();
        const replay = await readContent(JSON.stringify(record), ignoreRead, record.id);
        scope.assert.deepEqual(replay.identities, record.identities);
        scope.assert.equal(replay.placementTrace, null);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects missing and malformed run records',
        cases: [ null, '{' ],
        caseTitle(content) {
            return content === null ? 'rejects missing run records' : 'rejects malformed run JSON';
        },
        async test(scope) {
            const content = scope.parameters;

            await scope.assert.rejects(async function rejectUnreadableRecord() {
                await readContent(content, ignoreRead, 'retained-worker-run');
            }, { message: `Cannot read replay input: ${path.resolve('.overkill/runs/retained-worker-run.json')}` });
            return scope.assert.collect();
        }
    }),
    test('rejects traversal before reading the store', async function (scope) {
        let reads = 0;
        await scope.assert.rejects(async function rejectTraversal() {
            await readContent('{}', function observeRead() {
                reads += 1;
            }, '../outside');
        }, { message: 'Replay requires a retained run id.' });
        scope.assert.equal(reads, 0);
        return scope.assert.collect();
    })
]);
