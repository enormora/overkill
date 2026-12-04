import { isDeepStrictEqual } from 'node:util';
import type { APIOptions } from 'typescript-beta/async';
import { z } from 'zod/v4';
import { snapshotAdapterInputs } from '../../config/adapter-facts.ts';
import {
    compilerFileSystem,
    readStatObservation,
    sourceFingerprint,
    type DirectoryEntries
} from './compiler-file-system.ts';

type PathObservation<Value> = {
    readonly path: string;
    readonly value: Value;
};
const statSchema = z.strictObject({ mode: z.number(), size: z.number(), mtime: z.number() }).readonly();
type StatObservation = z.output<typeof statSchema>;

const observationPath = z.strictObject({ path: z.string() });
const fileObservation = observationPath.extend({ value: z.string().nullable() }).readonly();
const presenceObservation = observationPath.extend({ value: z.boolean() }).readonly();
const directoryEntriesObservation = observationPath
    .extend({
        value: z
            .strictObject({
                files: z.array(z.string()).readonly(),
                directories: z.array(z.string()).readonly()
            })
            .readonly()
    })
    .readonly();
const fileStatObservation = observationPath.extend({ value: statSchema.nullable() }).readonly();
const realPathObservation = observationPath.extend({ value: z.string() }).readonly();

export const frozenInputsSchema = z
    .strictObject({
        files: z.array(fileObservation).readonly(),
        directories: z.array(presenceObservation).readonly(),
        probes: z.array(presenceObservation).readonly(),
        directoryEntries: z.array(directoryEntriesObservation).readonly(),
        stats: z.array(fileStatObservation).readonly(),
        realPaths: z.array(realPathObservation).readonly()
    })
    .readonly();

export type FrozenInputs = z.output<typeof frozenInputsSchema>;

function observations<Value>(values: ReadonlyMap<string, Value>): readonly PathObservation<Value>[] {
    const entries = Array.from(values, function observation([ path, value ]) {
        return Object.freeze({ path, value });
    });
    const sorted = entries.toSorted(function byPath(left, right) {
        return left.path.localeCompare(right.path);
    });
    return Object.freeze(sorted);
}

function addedPaths<Value>(
    before: readonly PathObservation<Value>[],
    after: readonly PathObservation<Value>[]
): readonly PathObservation<Value>[] {
    if (before === after) {
        return [];
    }
    const knownPaths = new Set(before.map(function observedPath(observation) {
        return observation.path;
    }));
    return after.filter(function additionalPath(observation) {
        return !knownPaths.has(observation.path);
    });
}

export function additionalProjectInputs(before: FrozenInputs, after: FrozenInputs): FrozenInputs | null {
    if (before === after) {
        return null;
    }
    return {
        files: addedPaths(before.files, after.files),
        directories: addedPaths(before.directories, after.directories),
        probes: addedPaths(before.probes, after.probes),
        directoryEntries: addedPaths(before.directoryEntries, after.directoryEntries),
        stats: addedPaths(before.stats, after.stats),
        realPaths: addedPaths(before.realPaths, after.realPaths)
    };
}

export type ProjectInputObservation = {
    readonly fs: NonNullable<APIOptions['fs']> & Pick<typeof compilerFileSystem, 'readFile' | 'realpath'>;
    readonly captureRealPaths: (paths: readonly string[], signal: AbortSignal) => void;
    readonly retain: (inputs: FrozenInputs) => void;
    readonly snapshot: () => FrozenInputs;
};

type ObservedValues<Value> = {
    readonly record: (path: string, value: Value) => void;
    readonly retain: (entries: readonly PathObservation<Value>[]) => void;
    readonly snapshot: () => readonly PathObservation<Value>[];
};

export function observeProjectInputs(): ProjectInputObservation {
    let drift: Error | null = null;
    let inputs: FrozenInputs | null = null;
    function observe<Value>(): ObservedValues<Value> {
        const values = new Map<string, Value>();
        let captured: readonly PathObservation<Value>[] | null = null;
        function record(path: string, value: Value): void {
            if (!values.has(path)) {
                values.set(path, value);
                captured = null;
                inputs = null;
            } else if (!isDeepStrictEqual(values.get(path), value)) {
                drift = drift ?? new Error(`Type-test input changed after collection: ${path}`);
            }
        }
        return {
            record,
            retain(entries) {
                for (const { path, value } of entries) {
                    record(path, value);
                }
            },
            snapshot() {
                captured = captured ?? observations(values);
                return captured;
            }
        };
    }
    const observed = {
        files: observe<string | null>(),
        directories: observe<boolean>(),
        probes: observe<boolean>(),
        directoryEntries: observe<DirectoryEntries>(),
        stats: observe<StatObservation | null>(),
        realPaths: observe<string>()
    };
    return {
        captureRealPaths(paths, signal) {
            const resolvePath = compilerFileSystem.createRealPathLookup(paths);
            for (const path of paths) {
                signal.throwIfAborted();
                observed.realPaths.record(path, resolvePath(path));
            }
        },
        fs: {
            readFile(path: string) {
                const text = compilerFileSystem.readFile(path);
                observed.files.record(path, text === undefined ? null : sourceFingerprint(text));
                return text;
            },
            fileExists(path) {
                const value = compilerFileSystem.fileExists(path);
                observed.probes.record(path, value);
                return value;
            },
            directoryExists(path) {
                const value = compilerFileSystem.directoryExists(path);
                observed.directories.record(path, value);
                return value;
            },
            getAccessibleEntries(path) {
                const entries = compilerFileSystem.accessibleEntries(path);
                observed.directoryEntries.record(path, entries);
                return {
                    files: Array.from(entries.files),
                    directories: Array.from(entries.directories),
                    symlinks: undefined
                };
            },
            realpath(path: string) {
                const value = compilerFileSystem.realpath(path);
                observed.realPaths.record(path, value);
                return value;
            },
            stat(path) {
                const value = compilerFileSystem.stat(path);
                observed.stats.record(path, readStatObservation(value));
                return value;
            },
            writeFile() {
                throw new Error('Type-test analysis cannot emit files.');
            },
            removeFile() {
                throw new Error('Type-test analysis cannot remove files.');
            }
        },
        retain(retained) {
            observed.files.retain(retained.files);
            observed.directories.retain(retained.directories);
            observed.probes.retain(retained.probes);
            observed.directoryEntries.retain(retained.directoryEntries);
            observed.stats.retain(retained.stats);
            observed.realPaths.retain(retained.realPaths);
        },
        snapshot() {
            if (drift !== null) {
                throw drift;
            }
            inputs = inputs ?? Object.freeze({
                files: observed.files.snapshot(),
                directories: observed.directories.snapshot(),
                probes: observed.probes.snapshot(),
                directoryEntries: observed.directoryEntries.snapshot(),
                stats: observed.stats.snapshot(),
                realPaths: observed.realPaths.snapshot()
            });
            return inputs;
        }
    };
}

const recordedInputs = new WeakMap<FrozenInputs, ReturnType<typeof snapshotAdapterInputs>>();

export function frozenInputFacts(inputs: FrozenInputs): ReturnType<typeof snapshotAdapterInputs> {
    const existing = recordedInputs.get(inputs);
    if (existing !== undefined) {
        return existing;
    }
    const facts = snapshotAdapterInputs(inputs);
    recordedInputs.set(inputs, facts);
    return facts;
}
