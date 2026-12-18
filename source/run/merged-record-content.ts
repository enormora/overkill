import { resolve } from 'node:path';
import { runtimeStatePath } from '../config/types.ts';
import { mergedRecordSchema } from './merge-results-schema.ts';
import { encodeMergedEvidence, encodeRecordEvidence } from './record-evidence-wire.ts';
import type { MergeResultsCommand, MergedRunRecord } from './merge-results-types.ts';

type MergedRecordContent = {
    readonly directory: string;
    readonly file: string;
    readonly record: MergedRunRecord;
    readonly serialize: (record: MergedRunRecord) => string;
};

export function prepareMergedRecordContent(
    initial: MergedRunRecord,
    command: MergeResultsCommand
): MergedRecordContent {
    const directory = resolve(command.cwd, runtimeStatePath(command.config.runtimeStateDir));
    const merged = encodeMergedEvidence(initial, directory);
    const record = merged === initial ? initial : mergedRecordSchema.parse(merged);
    return {
        directory,
        file: resolve(directory, 'runs', `${initial.id}.json`),
        record,
        serialize(current) {
            const updated = {
                ...initial,
                status: current.status,
                result: {
                    ...initial.result,
                    status: current.result.status,
                    runnerErrors: current.result.runnerErrors
                }
            };
            const encoded = merged === initial
                ? encodeRecordEvidence(updated, directory, directory)
                : encodeMergedEvidence(updated, directory);
            return `${JSON.stringify(encoded)}\n`;
        }
    };
}
