export type Relation = 'assignableTo' | 'equal';
type EstablishedRelation = { readonly kind: 'established'; readonly holds: boolean; };
type InconclusiveRelation = { readonly kind: 'inconclusive'; readonly reason: string; };
export type RelationEvidence = EstablishedRelation | InconclusiveRelation;

export function established(holds: boolean): RelationEvidence {
    return { kind: 'established', holds };
}

export function provesDifference(evidence: RelationEvidence): boolean {
    return evidence.kind === 'established' && !evidence.holds;
}

export async function combinedEvidence<Entry>(
    entries: readonly Entry[],
    compareEntry: (entry: Entry, index: number) => Promise<RelationEvidence>
): Promise<RelationEvidence> {
    let combined = established(true);
    for (const [ index, entry ] of entries.entries()) {
        const evidence = await compareEntry(entry, index);
        if (provesDifference(evidence)) {
            return evidence;
        }
        combined = combined.kind === 'inconclusive' ? combined : evidence;
    }
    return combined;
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

export async function unorderedEvidence<Entry>(
    actual: readonly Entry[],
    expected: readonly Entry[],
    inconclusive: RelationEvidence,
    compare: (actual: Entry, expected: Entry) => Promise<RelationEvidence>
): Promise<RelationEvidence> {
    if (actual.length !== expected.length) {
        return established(false);
    }
    const pairs = actual.map(async function aligned(entry, index) {
        const target = expected[index];
        return target === undefined ? Promise.resolve(established(false)) : compare(entry, target);
    });
    const aligned = await Promise.all(pairs);
    if (
        aligned.every(function equivalent(result) {
            return result.kind === 'established' && result.holds;
        })
    ) {
        return established(true);
    }
    return matchingEvidence(
        await Promise.all(actual.map(async function compareToExpected(entry, row) {
            return await Promise.all(expected.map(async function compareMember(target, column) {
                return (row === column ? aligned[row] : undefined) ?? await compare(entry, target);
            }));
        })),
        inconclusive
    );
}
