export type Relation = 'assignableTo' | 'equal';
type EstablishedRelation = { readonly kind: 'established'; readonly holds: boolean; };
type InconclusiveRelation = { readonly kind: 'inconclusive'; readonly reason: string; };
export type RelationEvidence = EstablishedRelation | InconclusiveRelation;

export function established(holds: boolean): RelationEvidence {
    return { kind: 'established', holds };
}

type ComparisonMatrix = readonly (readonly RelationEvidence[])[];

function availableColumn(
    result: RelationEvidence | undefined,
    possible: boolean,
    seen: ReadonlySet<number>,
    column: number
): boolean {
    if (result === undefined || seen.has(column)) {
        return false;
    }
    return result.kind === 'inconclusive' ? possible : result.holds;
}

function completeMatching(matrix: ComparisonMatrix, possible: boolean): boolean {
    const assignments = new Map<number, number>();
    function augment(row: number): boolean {
        const seen = new Set<number>();
        const search = {
            visit(candidateRow: number): boolean {
                return matrix.some(function (_entry, index) {
                    return search.assign(candidateRow, index);
                });
            },
            assign(candidateRow: number, column: number): boolean {
                if (!availableColumn(matrix[candidateRow]?.[column], possible, seen, column)) {
                    return false;
                }
                seen.add(column);
                const previous = assignments.get(column);
                if (previous !== undefined && !search.visit(previous)) {
                    return false;
                }
                assignments.set(column, candidateRow);
                return true;
            }
        };
        return search.visit(row);
    }
    return matrix.every(function row(_entry, index) {
        return augment(index);
    });
}

export function matchingEvidence(matrix: ComparisonMatrix, inconclusive: RelationEvidence): RelationEvidence {
    if (completeMatching(matrix, false)) {
        return established(true);
    }
    return completeMatching(matrix, true) ? inconclusive : established(false);
}
