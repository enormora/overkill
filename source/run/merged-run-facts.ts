import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import { combineDiagnosticVolumes } from '../engine/diagnostic-volume.ts';
import { mergeImplementationCatalogs } from '../implementation-catalog.ts';
import type { MergeSource } from './merge-results-input.ts';
import type { MergedRecordDraft } from './merge-results-types.ts';

export function mergedRunFacts(sources: NonEmptyReadonlyArray<MergeSource>): MergedRecordDraft['facts'] {
    const { facts } = sources[0].record;
    return {
        ...facts,
        cases: sources.flatMap(function cases(source) {
            return source.record.facts.cases;
        }),
        diagnosticVolume: combineDiagnosticVolumes(sources.map(function volume(source) {
            return source.record.facts.diagnosticVolume;
        })),
        execution: { ...facts.execution, placementPlan: null },
        implementations: mergeImplementationCatalogs(sources.map(function catalog(source) {
            return source.record.facts.implementations;
        })),
        reproducibility: { ...facts.reproducibility, shard: { index: 1, total: 1 } }
    };
}
