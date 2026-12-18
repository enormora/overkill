import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod/v4';
import { serializeRunDiagnostics } from '../../../run/run-record-result.ts';
import type { RunResult } from '../../../packages/engine/engine.entry-point.ts';
import type { SingleRunRecord } from '../../../packages/run/run.entry-point.ts';

type StoreRelativeLocation = { readonly kind: 'store-relative'; readonly path: string; };
type Coverage = NonNullable<SingleRunRecord['coverage']>;
type RecordedResult = NonNullable<SingleRunRecord['result']>;
export type PortableCoverageRecord = Pick<SingleRunRecord, 'facts' | 'id' | 'identities' | 'request' | 'status'> & {
    readonly result:
        Pick<RecordedResult, 'planStatus' | 'status' | 'summary'> & {
            readonly artifacts: readonly unknown[];
        } |
        null;
    readonly coverage:
        Pick<Coverage, 'policy'> & {
            readonly directory: StoreRelativeLocation;
            readonly rawDataDirectory: StoreRelativeLocation;
        } |
        null;
};

export function expectStoreRelativeLocation(directory: string, file: string): StoreRelativeLocation {
    return { kind: 'store-relative', path: path.relative(directory, file).split(path.sep).join('/') };
}

export function expectRetainedArtifacts(
    directory: string,
    projectRoot: string,
    artifacts: RunResult['artifacts']
): readonly unknown[] {
    const storedPath = function storedPath(file: string): StoreRelativeLocation {
        return expectStoreRelativeLocation(directory, path.resolve(projectRoot, file));
    };
    return artifacts.map(function retainedArtifact(artifact) {
        const { payload } = artifact;
        if (payload.kind === 'coverage') {
            return {
                ...artifact,
                payload: {
                    ...payload,
                    directory: storedPath(payload.directory),
                    rawDataDirectory: storedPath(payload.rawDataDirectory),
                    reports: payload.reports.map(function retainedReport(report) {
                        return { ...report, path: storedPath(report.path) };
                    })
                }
            };
        }
        if (payload.kind === 'runtime-attachment' && payload.content.kind === 'file') {
            const content = { ...payload.content, path: storedPath(payload.content.path) };
            return { ...artifact, payload: { ...payload, content } };
        }
        return artifact;
    });
}

export function expectRetainedDiagnosticArtifacts(
    directory: string,
    projectRoot: string,
    result: RunResult
): readonly unknown[] {
    const { artifacts } = serializeRunDiagnostics(result);
    return expectRetainedArtifacts(directory, projectRoot, artifacts);
}

const artifactResultSchema = z.object({ artifacts: z.array(z.unknown()) });
const persistedArtifactsSchema = z.object({ result: artifactResultSchema });

export async function readPersistedArtifacts(directory: string, id: string): Promise<readonly unknown[]> {
    const record = await readFile(path.join(directory, 'runs', `${id}.json`), 'utf8');
    const saved: unknown = JSON.parse(record);
    return persistedArtifactsSchema.parse(saved).result.artifacts;
}
