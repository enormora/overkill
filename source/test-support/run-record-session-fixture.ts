import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { createDeterministicClock } from '@enormora/clock';
import { z } from 'zod';
import { createRunFacts } from '../run/run-facts.ts';
import { createRunRecordSession, type RunRecordSession } from '../run/run-record.ts';
import { defaultMicrotestProfile, defaultRunConfig, defaultRunRequest } from './run-command-factory.ts';
import { createMemoryHistoryStorage } from './memory-history-storage.ts';

const fixtureSeed = 42n;
export const recordId = '01K00000000000000000000000';
export const profile = defaultMicrotestProfile({ execution: { processModel: 'in-process', scheduling: 'serial' } });
const input = {
    config: defaultRunConfig({ profiles: { microtest: profile }, runtimeStateDir: 'state' }),
    engine: { kind: 'default' as const },
    files: [ { file: 'test.ts', fileSet: null, href: 'file:///project/test.ts', path: '/project/test.ts' } ] as const,
    profile,
    projectRoot: '/project',
    request: defaultRunRequest({ coverage: true })
};
const node = { arch: 'x64', platform: 'linux', version: '26.10.0' };
export const facts = createRunFacts({
    hostProcess: null,
    benchmarkHost: null,
    benchmarkCalibration: null,
    benchmarkNormalization: null,
    benchmarkPlacement: null,
    selectedIdentities: [],
    cases: [],
    config: input.config,
    dependencies: {
        createSeed() {
            return fixtureSeed;
        },
        node
    },
    durationHistory: null,
    engine: input.engine,
    placementPlan: null,
    projectRoot: input.projectRoot,
    request: input.request,
    scheduling: 'serial',
    workerCount: null
});

const requestSchema = z.looseObject({ seed: z.object({ value: z.string() }) });
const runnerErrorsSchema = z.array(z.looseObject({ message: z.string(), cause: z.unknown() }));
const resultSchema = z
    .looseObject({
        status: z.string(),
        summary: z.looseObject({ passed: z.number() }),
        runnerErrors: runnerErrorsSchema
    });
const snapshotSchema = z
    .looseObject({
        status: z.string(),
        startedAt: z.string(),
        facts: z.unknown(),
        runtime: z.unknown(),
        execution: z.unknown(),
        request: requestSchema,
        versions: z.looseObject({ engine: z.string().nullable() }),
        result: resultSchema
            .nullable()
    })
    .readonly();
export type RecordSessionSnapshot = z.output<typeof snapshotSchema>;

type RecordFixture = { readonly session: RunRecordSession; readonly writes: readonly RecordSessionSnapshot[]; };

type PersistenceProbes = {
    readonly storage: () => Promise<void> | void;
    readonly history: () => Promise<void> | void;
};

export function recordFixtureWithPersistenceProbes(
    failedWrites: readonly number[],
    probes: PersistenceProbes
): RecordFixture {
    const writes: RecordSessionSnapshot[] = [];
    let attempts = 0;
    const history = createMemoryHistoryStorage();
    const session = createRunRecordSession('/project/subdirectory', input, {
        detail: 'detailed',
        origin: null,
        history: {
            ...history,
            async beginRun(id, diagnosticVolume) {
                await probes.history();
                const release = await history.beginRun(id, diagnosticVolume);
                return async function releaseRecordedRun(committedStartedAt) {
                    await probes.history();
                    await release(committedStartedAt);
                };
            }
        },
        async maintainHistory() {
            await probes.history();
            return [];
        },
        createId() {
            return recordId;
        },
        node,
        store: {
            async write(filePath, content) {
                await probes.storage();
                attempts += 1;
                if (failedWrites.includes(attempts)) {
                    throw new Error(`Cannot write ${filePath}`);
                }
                const parsed: unknown = JSON.parse(content);
                writes.push(snapshotSchema.parse(parsed));
            }
        },
        versions: { engine: null, node: node.version, packages: { reporter: '1.2.3' } },
        wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n })
    });

    return { session, writes };
}

export function recordFixture(failedWrites: readonly number[]): RecordFixture {
    return recordFixtureWithPersistenceProbes(failedWrites, {
        storage() {
            return undefined;
        },
        history() {
            return undefined;
        }
    });
}

export function recordUnresolvedSeed(): void {
    createRunRecordSession(
        '/project',
        { ...input, request: { ...input.request, seed: { value: null } } },
        {
            detail: 'detailed',
            origin: null,
            history: createMemoryHistoryStorage(),
            async maintainHistory() {
                return [];
            },
            createId() {
                return recordId;
            },
            node,
            store: {
                async write() {
                    return undefined;
                }
            },
            versions: { engine: null, node: node.version, packages: {} },
            wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n })
        }
    );
}

export const drawEntropy = promisify(function requestEntropy(
    size: number,
    complete: (error: Error | null, bytes: Uint8Array) => void
): void {
    randomBytes(size, complete);
});
