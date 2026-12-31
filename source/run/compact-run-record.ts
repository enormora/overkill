import type { BenchmarkExecutionResult } from '../engine/benchmark-result.ts';
import type { MeasurementEvidence } from '../engine/measurement-evidence.ts';
import { summarizeBaselineReports } from './baseline-report-schema.ts';
import { historyRecordSchema, type HistoryRecord } from './history-record.ts';

import type { CompactRunRecord } from './run-record-types.ts';

const compactSamples: BenchmarkExecutionResult['rawSamples'] = {
    status: 'omitted',
    reference: null,
    reason: 'Detailed benchmark evidence was compacted.'
};

function compactMeasurements(measurement: MeasurementEvidence | null): MeasurementEvidence | null {
    return measurement === null ? null : {
        ...measurement,
        omitted: measurement.omitted + measurement.invocations.length,
        invocations: []
    };
}

function compactBenchmark(benchmark: BenchmarkExecutionResult | null): BenchmarkExecutionResult | null {
    if (benchmark === null) {
        return null;
    }
    const { lifecycle } = benchmark;
    return {
        ...benchmark,
        timeline: null,
        rawSamples: { ...compactSamples },
        lifecycle: lifecycle === null ? null : {
            ...lifecycle,
            measurement: compactMeasurements(lifecycle.measurement),
            warmup: { ...lifecycle.warmup, rawSamples: { ...compactSamples } }
        }
    };
}

function compactOutcomeSources(
    record: HistoryRecord
): Pick<CompactRunRecord, 'outcomeSources'> {
    return record.kind === 'merged' ? { outcomeSources: record.outcomeSources } : {};
}

export function compactHistoryRecord(record: HistoryRecord): CompactRunRecord {
    const value = {
        version: record.version,
        origins: record.origin === null ? record.origins : [ record.origin ],
        detail: 'compact' as const,
        kind: record.kind,
        ...compactOutcomeSources(record),
        id: record.id,
        startedAt: record.startedAt,
        status: record.status,
        versions: record.versions,
        identities: record.identities,
        execution: record.execution,
        request: record.request,
        facts: record.facts === null ? null : {
            ...record.facts,
            execution: {
                ...record.facts.execution,
                ...record.execution,
                testFamily: record.facts.execution.testFamily,
                profile: record.request.profile
            },
            implementations: null
        },
        replayPlan: null,
        replayProfile: null,
        evidence: 'summaries' as const,
        result: record.result === null ? null : {
            preparationFacts: record.result.preparationFacts,
            baselineReports: summarizeBaselineReports(record.result.baselineReports),
            status: record.result.status,
            storageLimited: record.result.storageLimited,
            summary: record.result.summary,
            timings: { summary: record.result.timings.summary },
            resourceChecks: record.result.resourceChecks,
            resourceVersions: record.result.resourceVersions,
            runnerErrors: record.result.runnerErrors,
            perTest: record.result.perTest.map(function outcome(test) {
                return {
                    workId: test.workId,
                    verdict: test.verdict,
                    durationMicroseconds: test.durationMicroseconds,
                    benchmark: compactBenchmark(test.benchmark)
                };
            })
        }
    };
    if (value.status === 'completed') {
        if (value.result === null) {
            throw new Error('Completed compact records require a result.');
        }
        return { ...value, status: 'completed', result: value.result };
    }
    return { ...value, status: value.status };
}

export function compactRunRecord(input: unknown): CompactRunRecord {
    return compactHistoryRecord(historyRecordSchema.parse(input));
}
