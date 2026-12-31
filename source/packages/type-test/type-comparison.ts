import type { Type } from 'typescript-compiler/async';
import { established, type RelationEvidence } from './relation-evidence.ts';
import type { TypeAnalysis } from './source-analysis-port.ts';

export type Comparison = {
    readonly analysis: TypeAnalysis;
    readonly compare: (context: Comparison, actual: Type, expected: Type) => Promise<RelationEvidence>;
    readonly binders: ReadonlyMap<number, number>;
    readonly active: ReadonlySet<string>;
};

export const unsupported: RelationEvidence = {
    kind: 'inconclusive',
    reason: 'Public compiler evidence does not establish structural equivalence for this type.'
};

export async function compareOptionalTypes(
    context: Comparison,
    actual: Type | undefined,
    expected: Type | undefined
): Promise<RelationEvidence> {
    return actual === undefined || expected === undefined
        ? established(actual === expected)
        : await context.compare(context, actual, expected);
}
