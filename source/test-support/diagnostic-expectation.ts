import type { CompleteDiff, Diff } from '../diff/diff-shape.ts';

export function expectPartialDiff(preview: CompleteDiff | null): Diff {
    return { kind: 'partial', preview, omission: { stage: 'serialization', reason: 'collection-diff', limit: null } };
}
