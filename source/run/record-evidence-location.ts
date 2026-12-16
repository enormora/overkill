import path from 'node:path';
import { z } from 'zod/v4';
import { isPathInside } from './path-containment.ts';

const reservedPathSegments = new Set([ '', '.', '..' ]);
const asciiControlLimit = 32;

export function isStoreRelativePath(file: string): boolean {
    const hasReservedCharacter = Array.from(file).some(function isReserved(character) {
        return character === ':' || character === '\\' ||
            (character.codePointAt(0) ?? asciiControlLimit) < asciiControlLimit;
    });
    return !hasReservedCharacter && file.split('/').every(function isPathSegment(segment) {
        return !reservedPathSegments.has(segment);
    });
}

const storeRelative = z.strictObject({
    kind: z.literal('store-relative'),
    path: z.string().refine(isStoreRelativePath)
});
const external = z.strictObject({
    kind: z.literal('external'),
    path: z.string().refine(function isAbsolute(file) {
        return path.posix.isAbsolute(file) || path.win32.isAbsolute(file);
    })
});
export const recordEvidenceLocationSchema = z.discriminatedUnion('kind', [ storeRelative, external ]);
export type RecordEvidenceLocation = Readonly<z.output<typeof recordEvidenceLocationSchema>>;

export function locateRecordedEvidence(directory: string, projectRoot: string, file: string): RecordEvidenceLocation {
    const absolute = path.resolve(projectRoot, file);
    const relative = path.relative(directory, absolute).split(path.sep).join('/');
    return isPathInside(directory, absolute) && isStoreRelativePath(relative)
        ? { kind: 'store-relative', path: relative }
        : { kind: 'external', path: absolute };
}
