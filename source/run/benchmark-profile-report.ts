import { z } from 'zod/v4';
import { formatCaseId } from '../test-backbone/identity.ts';
import { workIdSchema } from '../test-backbone/identity-schema.ts';
import type { BenchmarkProfileOutcome, BenchmarkProfileReport } from '../engine/benchmark-profiling.ts';
import type { RunResult } from '../engine/run-result.ts';

import { benchmarkProfileOutcomeSchema } from './benchmark-profile-evidence.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';

export const benchmarkProfilingAdapter = 'overkill:benchmark-profiling';

const profilesSchema = z.array(z.strictObject({
    work: workIdSchema,
    kind: z.enum([ 'cpu', 'heap' ]),
    outcome: benchmarkProfileOutcomeSchema
}));
const benchmarkProfileReportSchema = z.strictObject({
    version: z.literal(1),
    profiles: profilesSchema
});

type ProfileEvidence = Pick<RunResult, 'artifacts'> | { readonly artifacts: readonly RunRecordArtifact[]; };
type ArtifactPayload = ProfileEvidence['artifacts'][number]['payload'];
type AdapterPayload = Extract<ArtifactPayload, { readonly kind: 'adapter'; }>;

export function parseBenchmarkProfileOutcome(value: unknown): BenchmarkProfileOutcome {
    return benchmarkProfileOutcomeSchema.parse(value);
}

function isProfileReport(payload: ArtifactPayload): payload is AdapterPayload {
    return payload.kind === 'adapter' && payload.adapter === benchmarkProfilingAdapter;
}

export function decodeBenchmarkProfileReport(payload: ArtifactPayload): BenchmarkProfileReport | null {
    if (!isProfileReport(payload)) {
        return null;
    }
    const parsed = benchmarkProfileReportSchema.safeParse(payload.facts);
    return parsed.success ? parsed.data : null;
}

export function readBenchmarkProfileReport(result: ProfileEvidence): BenchmarkProfileReport | null {
    const artifact = result.artifacts.find(function isBenchmarkReport(entry) {
        return isProfileReport(entry.payload);
    });
    return artifact === undefined ? null : decodeBenchmarkProfileReport(artifact.payload);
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
