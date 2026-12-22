import path from 'node:path';
import { relativizeSourceLocationPath } from '../engine/reporting-context.ts';
import type { SourceLocation } from '../assertion-protocol/assertion-node-shape.ts';
import { isStoreRelativePath } from './record-evidence-location.ts';

const locationKeys = new Set([ 'definitionLocations', 'sourceLocations' ]);
const recordBranches = new Set([
    'replayPlan',
    'replayWitness',
    'result',
    'perTest',
    'attempts',
    'outcome',
    'failures',
    'checks',
    'check',
    'children',
    'resourceChecks',
    'files',
    'discoveredFiles',
    'cases',
    'orphans',
    'suitePath',
    'target',
    'artifacts',
    'payload',
    'authoritative',
    'conflicting'
]);

function recordSourceLocation(location: SourceLocation, root: string): SourceLocation {
    if (location.kind === 'unknown') {
        return location;
    }
    const file = relativizeSourceLocationPath(location, root).split(path.sep).join('/');
    if (!isStoreRelativePath(file)) {
        return { kind: 'unknown' };
    }
    return file === location.file ? location : { ...location, file };
}

function isSourceLocation(value: unknown): value is SourceLocation {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const kind: unknown = Reflect.get(value, 'kind');
    return kind === 'unknown' || kind === 'known' && typeof Reflect.get(value, 'file') === 'string';
}

function projectArray<Entry>(entries: readonly Entry[], project: (entry: Entry) => Entry): readonly Entry[] {
    const projected = entries.map(project);
    const unchanged = projected.every(function sameEntry(entry, index) {
        return Object.is(entry, entries[index]);
    });
    return unchanged ? entries : projected;
}

function projectLocations(value: unknown, root: string): unknown {
    return Array.isArray(value)
        ? projectArray(value, function project(location: unknown) {
            return isSourceLocation(location) ? recordSourceLocation(location, root) : location;
        })
        : value;
}

function projectField(
    key: string,
    value: unknown,
    root: string,
    project: (input: unknown, projectRoot: string) => unknown
): unknown {
    if (locationKeys.has(key)) {
        return projectLocations(value, root);
    }
    if (key === 'location' && isSourceLocation(value)) {
        return recordSourceLocation(value, root);
    }
    return recordBranches.has(key) ? project(value, root) : value;
}

type RecordField = readonly [key: string, value: unknown];

function projectFields(
    entries: readonly RecordField[],
    root: string,
    project: (input: unknown, projectRoot: string) => unknown
): Record<string, unknown> | undefined {
    const projected = projectArray(entries, function projectEntry(entry): RecordField {
        const [ key, child ] = entry;
        const next = projectField(key, child, root, project);
        return Object.is(next, child) ? entry : [ key, next ];
    });
    return projected === entries ? undefined : Object.fromEntries(projected);
}

export function recordSourceLocations(value: unknown, root: string): unknown {
    if (Array.isArray(value)) {
        return projectArray(value, function project(entry) {
            return recordSourceLocations(entry, root);
        });
    }
    if (typeof value !== 'object' || value === null) {
        return value;
    }
    return projectFields(Object.entries(value), root, recordSourceLocations) ?? value;
}
