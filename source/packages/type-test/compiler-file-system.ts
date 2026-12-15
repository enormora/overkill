/* eslint node/no-sync: "off" -- The native compiler requires synchronous filesystem callbacks. */
import {
    closeSync,
    openSync,
    readFileSync,
    existsSync,
    readdirSync,
    realpathSync,
    statSync,
    type Dirent,
    type Stats
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { hash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import type { FileSystemStat } from 'typescript-compiler/fs';

function missing(error: unknown): boolean {
    const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : null;
    return code === 'ENOENT' || code === 'ENOTDIR';
}
function readFile(path: string, encoding: 'utf8'): string | undefined;
function readFile(path: string, encoding: null): Buffer | undefined;
function readFile(path: string, encoding: 'utf8' | null): Buffer | string | undefined {
    try {
        return readFileSync(path, { encoding });
    } catch (error) {
        if (missing(error)) {
            return undefined;
        }
        throw error;
    }
}
function fileStatus(path: string, ignoreErrors: 'all' | 'missing'): Stats | undefined {
    try {
        return statSync(path, { throwIfNoEntry: false });
    } catch (error: unknown) {
        if (ignoreErrors === 'all' || missing(error)) {
            return undefined;
        }
        throw error;
    }
}
function directoryExists(path: string): boolean {
    return fileStatus(path, 'missing')?.isDirectory() ?? false;
}
export type DirectoryEntries = { readonly files: readonly string[]; readonly directories: readonly string[]; };

function listDirectory(path: string): readonly Dirent[] {
    try {
        return readdirSync(path, { withFileTypes: true });
    } catch (error) {
        if (missing(error)) {
            return [];
        }
        throw error;
    }
}

function accessibleEntries(path: string): DirectoryEntries {
    const files: string[] = [];
    const directories: string[] = [];
    const entries = listDirectory(path).toSorted(function byName(left, right) {
        return left.name.localeCompare(right.name);
    });
    for (const entry of entries) {
        const directory = entry.isDirectory() || entry.isSymbolicLink() && directoryExists(`${path}/${entry.name}`);
        (directory ? directories : files).push(entry.name);
    }
    return Object.freeze({ files: Object.freeze(files), directories: Object.freeze(directories) });
}
function realpath(path: string): string {
    if (resolve(path) === path) {
        try {
            return realpathSync.native(path);
        } catch {}
    }
    return existsSync(path) ? realpathSync(path) : path;
}
type CanonicalDirectory = {
    readonly path: string;
    readonly directEntries: ReadonlySet<string>;
};

export type RealPathAccess = {
    readonly realpath: RealPathLookup;
    readonly listDirectory: (path: string) => readonly Pick<Dirent, 'isSymbolicLink' | 'name'>[];
};

function captureCanonicalDirectory(directory: string, access: RealPathAccess): CanonicalDirectory | null {
    const path = access.realpath(directory);
    const directEntries = new Set<string>();
    for (const entry of access.listDirectory(directory)) {
        if (!entry.isSymbolicLink()) {
            directEntries.add(entry.name);
        }
    }
    return path === access.realpath(directory) ? { path, directEntries } : null;
}

function indexCanonicalDirectory(directory: string, access: RealPathAccess): CanonicalDirectory | null {
    try {
        return captureCanonicalDirectory(directory, access);
    } catch {
        return null;
    }
}

export type RealPathLookup = (path: string) => string;
type IndexedRealPath = { readonly parent: string; readonly entry: string; };

function indexRealPaths(paths: readonly string[]): ReadonlyMap<string, IndexedRealPath> {
    const minimumPathsToIndex = 4;
    const indexedPaths = new Map<string, IndexedRealPath>();
    for (const [ parent, siblings ] of Map.groupBy(paths, dirname)) {
        if (siblings.length >= minimumPathsToIndex) {
            for (const path of siblings) {
                const entry = basename(path);
                if (entry !== '' && resolve(path) === path) {
                    indexedPaths.set(path, { parent, entry });
                }
            }
        }
    }
    return indexedPaths;
}

export function planRealPathLookupsUsing(paths: readonly string[], access: RealPathAccess): () => RealPathLookup {
    const indexedPaths = indexRealPaths(paths);
    return function beginLookup() {
        const directories = new Map<string, CanonicalDirectory | null>();
        return function resolvePath(path) {
            const indexed = indexedPaths.get(path);
            if (indexed === undefined) {
                return access.realpath(path);
            }
            const { parent, entry } = indexed;
            if (!directories.has(parent)) {
                directories.set(parent, indexCanonicalDirectory(parent, access));
            }
            const directory = directories.get(parent);
            return directory?.directEntries.has(entry) === true ? join(directory.path, entry) : access.realpath(path);
        };
    };
}

const realPathAccess = { realpath, listDirectory };

export function planRealPathLookups(paths: readonly string[]): () => RealPathLookup {
    return planRealPathLookupsUsing(paths, realPathAccess);
}

function stat(path: string): FileSystemStat | undefined {
    const value = fileStatus(path, 'missing');
    return value === undefined ? undefined : { mode: value.mode, size: value.size, mtime: value.mtime };
}
export const compilerFileSystem = {
    readFile(path: string): string | undefined {
        return readFile(path, 'utf8');
    },
    directoryExists,
    accessibleEntries,
    realpath,
    createRealPathLookup(paths: readonly string[]): RealPathLookup {
        return planRealPathLookups(paths)();
    },
    stat,
    fileExists(path: string): boolean {
        const value = fileStatus(path, 'all');
        return value !== undefined && !value.isDirectory();
    }
};

export function sourceFingerprint(source: Buffer | string): string {
    return hash('sha256', typeof source === 'string' || isUtf8(source) ? source : source.toString('utf8'));
}

export function readCompilerFileFingerprint(path: string): string | null {
    const bytes = readFile(path, null);
    return bytes === undefined ? null : sourceFingerprint(bytes);
}

function createBufferedFileReader(reusable: Buffer): (path: string) => Buffer | undefined {
    const unknownSize = new Error('Cannot reuse a read buffer for a file of unknown size.');
    const readOptions = {
        buffer(size: number) {
            if (size === 0) {
                throw unknownSize;
            }
            return size <= reusable.length ? reusable : Buffer.allocUnsafe(size);
        }
    };
    function readBufferedFile(descriptor: number): Buffer {
        try {
            return readFileSync(descriptor, readOptions);
        } catch (error: unknown) {
            if (error === unknownSize) {
                return readFileSync(descriptor);
            }
            throw error;
        }
    }
    return function readBytes(path: string) {
        try {
            const descriptor = openSync(path, 'r');
            try {
                return readBufferedFile(descriptor);
            } finally {
                closeSync(descriptor);
            }
        } catch (error: unknown) {
            if (missing(error)) {
                return undefined;
            }
            throw error;
        }
    };
}

export function createRetainedCompilerFingerprinter(
    readBytes: (path: string) => Buffer | undefined,
    reusable: Buffer
): typeof readCompilerFileFingerprint {
    const minimumRetainedBytes = 4096;
    const maximumRetainedBytes = 16_777_216;
    const retained = new Map<string, { readonly bytes: Buffer; readonly fingerprint: string; }>();
    let retainedBytes = 0;
    function retainFingerprint(path: string, bytes: Buffer, fingerprint: string, previousLength: number): void {
        const updatedBytes = retainedBytes - previousLength + bytes.length;
        if (bytes.length >= minimumRetainedBytes && updatedBytes <= maximumRetainedBytes) {
            retained.set(path, { bytes: bytes.buffer === reusable.buffer ? Buffer.from(bytes) : bytes, fingerprint });
            retainedBytes = updatedBytes;
        }
    }
    return function readFingerprint(path) {
        const bytes = readBytes(path);
        if (bytes === undefined) {
            return null;
        }
        const previous = retained.get(path);
        if (previous !== undefined && bytes.equals(previous.bytes)) {
            return previous.fingerprint;
        }
        const fingerprint = sourceFingerprint(bytes);
        retainFingerprint(path, bytes, fingerprint, previous === undefined ? 0 : previous.bytes.length);
        return fingerprint;
    };
}

export function createCompilerFileFingerprinter(): typeof readCompilerFileFingerprint {
    const reusableBufferBytes = 65_536;
    const reusable = Buffer.allocUnsafeSlow(reusableBufferBytes);
    return createRetainedCompilerFingerprinter(createBufferedFileReader(reusable), reusable);
}

export function readStatObservation(
    metadata: Readonly<FileSystemStat> | undefined
): { readonly mode: number; readonly size: number; readonly mtime: number; } | null {
    return metadata === undefined
        ? null
        : Object.freeze({ mode: metadata.mode, size: metadata.size, mtime: metadata.mtime.getTime() });
}
