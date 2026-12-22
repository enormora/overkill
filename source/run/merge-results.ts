import { ulid } from 'ulid';
import { createClock } from '@enormora/clock';
import { mergeImplementationCatalogs } from '../implementation-catalog.ts';
import { currentRunRecordVersion } from '../run-record-header.ts';
import type { MergedRecordOutcome } from './merged-record-session.ts';
import { serializeRunDiagnostics } from './run-record-result.ts';
import type { MergeResultsCommand, MergedRecordDraft, MergedRunRecord } from './merge-results-types.ts';

async function aggregateMergeResults(command: MergeResultsCommand): Promise<MergedRunRecord> {
    const started = new Date(createClock().currentUnixEpochMilliseconds);
    const startedAt = started.toISOString();
    const [ { describeMergeArtifactSource, readMergeSources }, { assessMergeSources }, { mergedRunResult } ] =
        await Promise.all([
            import('./merge-results-input.ts'),
            import('./merge-results-assessment.ts'),
            import('./merged-run-result.ts')
        ]);
    const { sources, errors } = assessMergeSources(await readMergeSources(command));
    const result = mergedRunResult(sources);
    const diagnostics = serializeRunDiagnostics({
        resourceChecks: [],
        artifacts: [],
        perTest: [],
        runnerErrors: errors
    });
    const [ first, ...remaining ] = sources;
    const { record } = first;
    const merged: MergedRecordDraft = {
        artifactSources: sources.map(describeMergeArtifactSource),
        failureFollowUp: sources.flatMap(function followUp(source) {
            return source.record.failureFollowUp;
        }),
        outcomeSources: sources.map(function outcomeSource(source) {
            const { execution } = source.record.facts;
            return {
                checkout: source.record.origin?.checkout ?? null,
                outcomeCount: source.record.result.perTest.length,
                metadata: {
                    profile: execution.profile,
                    testFamily: execution.testFamily,
                    processModel: execution.processModel,
                    scheduling: execution.scheduling,
                    workerLifecycle: execution.processModel === 'worker-pool' ? execution.workerLifecycle : null
                }
            };
        }),
        id: ulid(),
        kind: 'merged',
        origins: sources.flatMap(function origin(source) {
            return source.record.origin === null ? [] : [ source.record.origin ];
        }),
        detail: 'detailed',
        version: currentRunRecordVersion,
        status: 'started',
        startedAt,
        facts: {
            ...record.facts,
            implementations: mergeImplementationCatalogs(sources.map(function catalog(source) {
                return source.record.facts.implementations;
            })),
            cases: sources.flatMap(function cases(source) {
                return source.record.facts.cases;
            }),
            execution: { ...record.facts.execution, placementPlan: null },
            reproducibility: { ...record.facts.reproducibility, shard: { index: 1, total: 1 } }
        },
        identities: sources.flatMap(function identities(source) {
            return source.record.identities;
        }),
        lineage: [
            { id: record.id, path: first.path },
            ...remaining.map(function lineage(source) {
                return { id: source.record.id, path: source.path };
            })
        ],
        runtime: [
            record.runtime,
            ...remaining.map(function runtime(source) {
                return source.record.runtime;
            })
        ],
        versions: { engine: record.versions.engine, packages: record.versions.packages },
        result: {
            ...result,
            runnerErrors: [ ...result.runnerErrors, ...diagnostics.runnerErrors ],
            status: errors.length > 0 ? 'failed' : result.status
        }
    };
    return merged;
}

export async function executeMergeResults(command: MergeResultsCommand): Promise<MergedRecordOutcome> {
    const { executeMergedRecord } = await import('./merged-record-session.ts');
    return await executeMergedRecord(command, await aggregateMergeResults(command));
}

export async function mergeResults(command: MergeResultsCommand): Promise<MergedRunRecord> {
    const outcome = await executeMergeResults(command);
    return outcome.record;
}
