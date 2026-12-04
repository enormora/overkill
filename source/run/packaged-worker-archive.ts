import { readFile } from 'node:fs/promises';

const archiveUrl = new URL('./worker-runtime-assets.txt', import.meta.url);

type ArchiveEntry = readonly [name: string, length: number];

const archiveEntryFields = 2;

function isArchiveLength(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isArchiveEntry(value: unknown): value is ArchiveEntry {
    return Array.isArray(value) && value.length === archiveEntryFields &&
        typeof value[0] === 'string' && /^(?:\d+|[a-z-]+)\.(?:mjs|cjs|blob|json)$/u.test(value[0]) &&
        isArchiveLength(value[1]);
}

function readArchiveEntries(contents: Readonly<Buffer>, headerEnd: number): readonly ArchiveEntry[] {
    const header: unknown = JSON.parse(contents.toString('utf8', 0, headerEnd));
    if (!Array.isArray(header) || !header.every(isArchiveEntry)) {
        throw new Error('Invalid worker runtime archive index.');
    }
    return header;
}

function archiveSources(
    contents: Readonly<Buffer>,
    entries: readonly ArchiveEntry[],
    bodyOffset: number
): ReadonlyMap<string, Uint8Array> {
    const assets = new Map<string, Uint8Array>();
    let offset = bodyOffset;
    for (const [ name, length ] of entries) {
        if (assets.has(name) || offset + length > contents.length) {
            throw new Error('Invalid worker runtime archive entry.');
        }
        assets.set(name, contents.subarray(offset, offset + length));
        offset += length;
    }
    if (offset !== contents.length) {
        throw new Error('Invalid worker runtime archive length.');
    }
    return assets;
}

export async function readPackagedRuntimeArchive(url: URL): Promise<ReadonlyMap<string, Uint8Array>> {
    const contents = await readFile(url);
    const headerEnd = contents.indexOf('\n');
    return archiveSources(contents, readArchiveEntries(contents, headerEnd), headerEnd + 1);
}

export async function readPackagedWorkerArchive(): Promise<ReadonlyMap<string, Uint8Array>> {
    return await readPackagedRuntimeArchive(archiveUrl);
}
