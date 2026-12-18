import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FamilyValue } from '../engine/test-family.ts';
import { isPathInside } from './path-containment.ts';
import type { ReplayRunRecord } from './replay-record-types.ts';

type RebasePath = (value: string) => string;

function rebaseValue(value: FamilyValue, rebase: RebasePath): FamilyValue {
    if (typeof value === 'string') {
        return rebase(value);
    }
    if (Array.isArray(value)) {
        const entries: readonly FamilyValue[] = value;
        return entries.map(function rebaseEntry(entry) {
            return rebaseValue(entry, rebase);
        });
    }
    if (typeof value === 'object' && value !== null) {
        const entries: readonly [string, FamilyValue][] = Object.entries(value);
        return Object.fromEntries(entries.map(function rebaseEntry([ key, child ]) {
            return [ rebase(key), rebaseValue(child, rebase) ];
        }));
    }
    return value;
}

function parseCompilerFile(value: string): string {
    if (!value.startsWith('file:')) {
        return value;
    }
    try {
        return fileURLToPath(value);
    } catch {
        return value;
    }
}

function rebaseCompilerPath(value: string, original: string, root: string): string {
    const candidate = parseCompilerFile(value);
    if (!path.isAbsolute(candidate) || !isPathInside(original, candidate)) {
        return value;
    }
    const rebased = path.resolve(root, path.relative(original, candidate));
    return value.startsWith('file:') ? pathToFileURL(rebased).href : rebased;
}

export function rebaseCompilerReplayFacts(record: ReplayRunRecord, root: string): ReplayRunRecord['facts']['family'] {
    const { historicalProjectRoot, facts } = record;
    const { family } = facts;
    if (historicalProjectRoot === null || historicalProjectRoot === root || family?.id !== '@overkill-dev/type-test') {
        return family;
    }
    function rebase(value: string): string {
        return rebaseCompilerPath(value, historicalProjectRoot ?? root, root);
    }
    return {
        ...family,
        preparation: rebaseValue(family.preparation, rebase),
        collection: rebaseValue(family.collection, rebase)
    };
}
