import { canonicalIdentityJson } from '../canonical-identity.ts';
import { artifactReferenceKey } from '../engine/run-artifact.ts';
import type { RunArtifact, RunResult, PerTestResult } from '../engine/run-result.ts';
import { workIdentityKey } from '../test-backbone/identity.ts';
import type { ReadingAttribution } from '../engine/measurement-evidence.ts';
import { readRawBenchmarkSamples } from './benchmark-sample-data.ts';

type AvailableSamples = {
    readonly kind: 'available';
    readonly metrics: Readonly<Record<string, readonly number[]>>;
    readonly partial: boolean;
};
type UnavailableSamples = { readonly kind: 'unavailable'; readonly reason: string; };
export type BenchmarkSampleEvidence = AvailableSamples | UnavailableSamples;
function assertSampleAttempt(artifact: RunArtifact, test: PerTestResult): void {
    const attempt = test.attempts.at(-1)?.attempt;
    if (artifact.id.attempt === null || artifact.id.attempt.index !== attempt?.index) {
        throw new Error('Raw sample artifact belongs to another workload, runtime, case, or attempt.');
    }
}
function assertSampleOwner(artifact: RunArtifact, test: PerTestResult): void {
    const { id } = artifact;
    assertSampleAttempt(artifact, test);
    if (id.scope.kind !== 'case') {
        throw new Error('Raw sample artifact belongs to another workload, runtime, case, or attempt.');
    }
    const owner = {
        familyVariant: id.familyVariant,
        case: id.scope.case,
        workload: id.workload,
        runtimes: id.runtimes
    };
    if (workIdentityKey(owner) !== workIdentityKey(test.workId)) {
        throw new Error('Raw sample artifact belongs to another workload, runtime, case, or attempt.');
    }
}
function assertReadingOwner(attribution: ReadingAttribution | null, test: PerTestResult): void {
    if (attribution === null) {
        return;
    }
    const { invocation } = attribution;
    const expected = canonicalIdentityJson([ workIdentityKey(test.workId), test.attempts.at(-1)?.attempt, 'measured' ]);
    const actual = canonicalIdentityJson([ workIdentityKey(invocation.work), invocation.attempt, invocation.phase ]);
    if (actual !== expected) {
        throw new Error('Raw sample attribution differs from its recorded work or attempt.');
    }
}
function availableSamples(value: unknown, test: PerTestResult): Readonly<Record<string, readonly number[]>> {
    const parsed = readRawBenchmarkSamples(value);
    const metrics = Object.fromEntries(
        Object.entries(parsed.metrics).map(function availableValues([ name, readings ]) {
            const provenance = test.benchmark?.metrics[name]?.provenance;
            for (const { reading, attribution } of readings) {
                assertReadingOwner(attribution, test);
                if (
                    reading.availability === 'available' &&
                    canonicalIdentityJson(reading.provenance) !== canonicalIdentityJson(provenance)
                ) {
                    throw new Error(`Raw sample provenance differs from metric ${name}.`);
                }
            }
            return [
                name,
                readings.flatMap(function availableReading({ reading }) {
                    return reading.availability === 'available' ? reading.value : [];
                })
            ];
        })
    );
    return metrics;
}

type RetainedEvidence = { readonly kind: 'retained'; readonly reference: string; readonly partial: boolean; };
function retainedEvidence(test: PerTestResult): RetainedEvidence | UnavailableSamples {
    const evidence = test.benchmark?.rawSamples;
    if (evidence === undefined) {
        return { kind: 'unavailable', reason: 'No raw samples recorded.' };
    }
    if (evidence.status === 'omitted' || evidence.reference === null) {
        return { kind: 'unavailable', reason: evidence.reason ?? 'No raw samples recorded.' };
    }
    return { kind: 'retained', reference: evidence.reference, partial: evidence.status === 'truncated' };
}
function sampleContent(artifact: RunArtifact, test: PerTestResult, partial: boolean): BenchmarkSampleEvidence {
    const { payload } = artifact;
    if (payload.kind !== 'runtime-attachment' || payload.name !== 'benchmark-samples') {
        throw new Error('Raw sample reference does not identify benchmark samples.');
    }
    if (payload.content.kind !== 'json') {
        return { kind: 'unavailable', reason: 'Raw sample content is not retained as JSON.' };
    }
    return { kind: 'available', metrics: availableSamples(payload.content.value, test), partial };
}
function referencedSamples(
    artifacts: ReadonlyMap<string, RunArtifact>,
    test: PerTestResult,
    evidence: RetainedEvidence
): BenchmarkSampleEvidence {
    const reference: unknown = JSON.parse(evidence.reference);
    const key = artifactReferenceKey(reference);
    const artifact = artifacts.get(key);
    if (artifact === undefined) {
        return { kind: 'unavailable', reason: 'Referenced raw sample artifact is unavailable.' };
    }
    assertSampleOwner(artifact, test);
    return sampleContent(artifact, test, evidence.partial);
}
export function createBenchmarkSampleReader(result: RunResult): (test: PerTestResult) => BenchmarkSampleEvidence {
    const artifacts = new Map<string, RunArtifact>();
    for (const artifact of result.artifacts) {
        const key = artifactReferenceKey(artifact.id);
        if (!artifacts.has(key)) {
            artifacts.set(key, artifact);
        }
    }
    return function readSamples(test) {
        const evidence = retainedEvidence(test);
        return evidence.kind === 'unavailable' ? evidence : referencedSamples(artifacts, test, evidence);
    };
}
export function readBenchmarkSamples(result: RunResult, test: PerTestResult): BenchmarkSampleEvidence {
    return createBenchmarkSampleReader(result)(test);
}
