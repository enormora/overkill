export type TemporaryDirectoryFiles = Readonly<Record<string, Uint8Array | string>>;

const traversalSegments = new Set([ '', '.', '..' ]);

function staysInsideDirectory(filePath: string): boolean {
    return !filePath.includes('\\') && filePath.split('/').every(function isEntryName(segment) {
        return !traversalSegments.has(segment);
    });
}

export function assertTemporaryDirectoryFiles(files: TemporaryDirectoryFiles): void {
    for (const filePath of Object.keys(files)) {
        if (!staysInsideDirectory(filePath)) {
            throw new TypeError(
                `Temporary directory files require relative paths with forward slashes: "${filePath}".`
            );
        }
    }
}
