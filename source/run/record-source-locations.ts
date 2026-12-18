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
    return isStoreRelativePath(file) ? { ...location, file } : { kind: 'unknown' };
}

function isSourceLocation(value: unknown): value is SourceLocation {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const kind: unknown = Reflect.get(value, 'kind');
    return kind === 'unknown' || kind === 'known' && typeof Reflect.get(value, 'file') === 'string';
}

function projectLocations(value: unknown, root: string): unknown {
    return Array.isArray(value)
        ? value.map(function project(location: unknown) {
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

export function recordSourceLocations(value: unknown, root: string): unknown {
    if (Array.isArray(value)) {
        return value.map(function project(entry: unknown) {
            return recordSourceLocations(entry, root);
        });
    }
    if (typeof value !== 'object' || value === null) {
        return value;
    }
    const entries: [string, unknown][] = Object.entries(value);
    return Object.fromEntries(entries.map(function project([ key, child ]) {
        return [ key, projectField(key, child, root, recordSourceLocations) ];
    }));
}
