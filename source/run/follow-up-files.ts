import { stat } from 'node:fs/promises';
import { parseWitnessFile, type WitnessFile } from '../test-backbone/witness-file.ts';
import { readWitnessReplayFile } from './replay-input.ts';

type FollowUpFileInfo = {
    readonly size: number;
    readonly isDirectory: () => boolean;
    readonly isFile: () => boolean;
};

export type FollowUpFiles = {
    readonly stat: (file: string) => Promise<FollowUpFileInfo | null>;
    readonly read: (file: string) => Promise<unknown>;
};

export const nodeFollowUpFiles: FollowUpFiles = {
    async stat(file) {
        try {
            return await stat(file);
        } catch {
            return null;
        }
    },
    read: readWitnessReplayFile
};

async function readCompleteWitness(files: FollowUpFiles, file: string, bytes: number): Promise<WitnessFile | null> {
    const metadata = await files.stat(file);
    if (metadata?.isFile() !== true || metadata.size !== bytes) {
        return null;
    }
    return parseWitnessFile(await files.read(file));
}

export async function readFollowUpWitness(
    files: FollowUpFiles,
    file: string,
    bytes: number
): Promise<WitnessFile | null> {
    try {
        return await readCompleteWitness(files, file, bytes);
    } catch {
        return null;
    }
}
