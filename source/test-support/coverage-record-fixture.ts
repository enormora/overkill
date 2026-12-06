import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { selectTestProfile } from '../run/test-profile.ts';
import { createReporterDispatcher } from '../engine/reporter-dispatcher.ts';
import type { RecordedCoverageRequest } from '../run/recorded-coverage-types.ts';
import { createRunFacts } from '../run/run-facts.ts';

import type { RunFacts, NormalizedConfig } from '../packages/run/run.entry-point.ts';
import { defaultRunRequest } from './run-command-factory.ts';
import { fakeWorkerPoolRuntimeDependencies } from './worker-pool-runtime-fixtures.ts';

const filesVariantSchema = z.object({ cases: z.array(z.unknown()) });
const filesSchema = z.array(filesVariantSchema);
const discoveredFilesSchema = z.array(z.object({ file: z.string() }));
const replayPlanSchema = z
    .object({
        defined: z.number(),
        files: filesSchema,
        discoveredFiles: discoveredFilesSchema
    });
const resultSchema = z
    .object({
        artifacts: z.array(z.unknown()),
        runnerErrors: z.array(z.unknown()),
        status: z.enum([ 'failed', 'passed' ])
    });
const recordSnapshotSchema = z.object({
    version: z.number().int().positive(),
    replayPlan: replayPlanSchema
        .nullable(),
    coverage: z.object({ directory: z.string(), rawDataDirectory: z.string() }).nullable(),
    facts: z.unknown(),
    result: resultSchema
        .nullable(),
    status: z.enum([ 'completed', 'interrupted', 'started' ])
});
type RecordSnapshot = Readonly<z.infer<typeof recordSnapshotSchema>>;

export type CoverageRecordFixture = {
    readonly facts: RunFacts;
    readonly records: readonly RecordSnapshot[];
    readonly request: Pick<RecordedCoverageRequest, 'command' | 'dependencies' | 'input' | 'timing'>;
};

function discardOutput(): void {
    return undefined;
}

function coverageFixtureDependencies(): RecordedCoverageRequest['dependencies'] {
    const dependencies = fakeWorkerPoolRuntimeDependencies();
    const environment = {};
    return {
        ...dependencies,
        runtimeCapabilityPolicy: {
            ...dependencies.runtimeCapabilityPolicy,
            readEnvironment() {
                return environment;
            }
        }
    };
}

async function createCoverageRecordFixture(
    config: NormalizedConfig,
    failedWrites: readonly number[],
    directory: string
): Promise<CoverageRecordFixture> {
    const dependencies = coverageFixtureDependencies();
    const records: RecordSnapshot[] = [];
    let writes = 0;
    const input = {
        benchmarkPurpose: 'compare' as const,
        benchmarkHost: null,
        benchmarkCalibration: null,
        benchmarkNormalization: null,
        config: { ...config, runtimeStateDir: directory },
        engine: { kind: 'default' as const },
        files: [ { file: 'fixture.ts', fileSet: null, href: 'file:///fixture.ts', path: '/fixture.ts' } ] as const,
        profile: selectTestProfile('microtest', config),
        projectRoot: process.cwd(),
        request: defaultRunRequest({ coverage: true })
    };

    const request = {
        command: { config: input.config, cwd: process.cwd(), engine: input.engine, request: input.request },
        dependencies: {
            ...dependencies,
            reporterDispatcher: createReporterDispatcher({
                stderr: { writeLine: discardOutput },
                stdout: { writeLine: discardOutput },
                wallClock: dependencies.wallClock
            }),
            runtimeStateStore: {
                ...dependencies.runtimeStateStore,
                async write(filePath: string, content: string) {
                    if (path.basename(path.dirname(filePath)) !== 'runs') {
                        return;
                    }
                    writes += 1;
                    if (failedWrites.includes(writes)) {
                        throw new Error(`Cannot write ${filePath}`);
                    }
                    records.push(recordSnapshotSchema.parse(JSON.parse(content)));
                }
            }
        },
        input: { ...input, profile: input.profile },
        timing: null
    };

    return {
        facts: createRunFacts({
            hostProcess: null,
            benchmarkHost: null,
            benchmarkCalibration: null,
            benchmarkNormalization: null,
            benchmarkPlacement: null,
            selectedIdentities: [],
            cases: [],
            config: input.config,
            dependencies,
            durationHistory: null,
            engine: input.engine,
            placementPlan: null,
            projectRoot: input.projectRoot,
            request: input.request,
            scheduling: input.profile.execution.scheduling,
            workerCount: null
        }),
        records,
        request
    };
}

export async function withCoverageRecordFixture<Value>(
    config: NormalizedConfig,
    failedWrites: readonly number[],
    work: (fixture: CoverageRecordFixture) => Promise<Value>
): Promise<Value> {
    await mkdir('target', { recursive: true });
    const directory = await mkdtemp('target/coverage-record-');
    try {
        return await work(await createCoverageRecordFixture(config, failedWrites, directory));
    } finally {
        await rm(path.resolve(directory), { force: true, recursive: true });
    }
}

export async function withMemoryCoverageRecordFixture<Value>(
    config: NormalizedConfig,
    failedWrites: readonly number[],
    work: (fixture: CoverageRecordFixture) => Promise<Value>
): Promise<Value> {
    return await work(await createCoverageRecordFixture(config, failedWrites, 'target/coverage-record-unit'));
}

export async function writeNativeCoverage(directory: string): Promise<void> {
    const url = new URL('../integration-tests/runtime/fixtures/coverage-source.ts', import.meta.url);
    const source = await readFile(url, 'utf8');
    await writeFile(
        path.join(directory, 'coverage-test.json'),
        JSON.stringify({
            result: [ {
                functions: [ {
                    functionName: '',
                    isBlockCoverage: true,
                    ranges: [ { count: 0, endOffset: source.length, startOffset: 0 } ]
                } ],
                scriptId: '1',
                url: url.href
            } ],
            timestamp: 0
        })
    );
}
