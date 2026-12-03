import { z } from 'zod/v4';
import { formatCaseId } from '../engine/identity.ts';
import { workIdSchema } from '../engine/identity-schema.ts';
import type { BenchmarkProfileOutcome, BenchmarkProfileReport } from '../engine/benchmark-profiling.ts';
import type { RunResult } from '../engine/run-result.ts';

import { benchmarkProfileOutcomeSchema } from '../engine/benchmark-profile-schema.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';

export const benchmarkProfilingAdapter = 'overkill:benchmark-profiling';

const benchmarkProfileReportSchema = z.strictObject({
    version: z.literal(1),
    profiles: z.array(z.strictObject({
        work: workIdSchema,
        kind: z.enum([ 'cpu', 'heap' ]),
        outcome: benchmarkProfileOutcomeSchema
    }))
});

type ProfileEvidence = Pick<RunResult, 'artifacts'> | { readonly artifacts: readonly RunRecordArtifact[]; };

export function parseBenchmarkProfileOutcome(value: unknown): BenchmarkProfileOutcome {
    return benchmarkProfileOutcomeSchema.parse(value);
}

export function readBenchmarkProfileReport(result: ProfileEvidence): BenchmarkProfileReport | null {
    const artifact = result.artifacts.find(function isProfileReport(entry) {
        return entry.payload.kind === 'adapter' && entry.payload.adapter === benchmarkProfilingAdapter;
    });
    const parsed = benchmarkProfileReportSchema.safeParse(
        artifact?.payload.kind === 'adapter' ? artifact.payload.facts : null
    );
    return parsed.success ? parsed.data : null;
}

function describeOutcome(outcome: BenchmarkProfileOutcome): string {
    if (outcome.status === 'captured') {
        return `: ${JSON.stringify(outcome.path)}`;
    }
    const path = outcome.status === 'incomplete' && outcome.path !== null
        ? ` (${JSON.stringify(outcome.path)})`
        : '';
    return ` ${outcome.status}: ${JSON.stringify(outcome.reason)}${path}`;
}

export function formatBenchmarkProfileReport(result: ProfileEvidence): readonly string[] {
    const report = readBenchmarkProfileReport(result);
    return report?.profiles.map(function describeProfile({ kind, outcome, work }) {
        const name = formatCaseId(work.case);
        const workload = work.workload === null ? '' : ` [workload=${JSON.stringify(work.workload.name)}]`;
        const runtime = work.runtimes.length === 0 ? '' : ` [runtime=${JSON.stringify(work.runtimes)}]`;
        const prefix = `${kind === 'cpu' ? 'CPU' : 'Heap'} profile for ${name}${workload}${runtime}`;
        return prefix + describeOutcome(outcome);
    }) ?? [];
}
