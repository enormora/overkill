import type { TSESLint } from '@typescript-eslint/utils';

type Segment = TSESLint.CodePathSegment;
export type ReadSuccessors = (segment: Segment) => readonly Segment[];

export function collectReachableSegments(
    starts: Iterable<Segment>,
    readSuccessors: ReadSuccessors
): ReadonlySet<Segment> {
    const reachable = new Set(starts);
    const pending = Array.from(reachable);

    function followSuccessors(segment: Segment): void {
        const successors = readSuccessors(segment).filter(function isUnvisited(successor) {
            return successor.reachable && !reachable.has(successor);
        });
        for (const successor of successors) {
            reachable.add(successor);
            pending.push(successor);
        }
    }

    while (pending.length > 0) {
        pending.splice(0).forEach(followSuccessors);
    }
    return reachable;
}
