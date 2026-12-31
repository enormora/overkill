import { execFile } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod/v4';

type PublishedBenchmark = {
    readonly directory: string;
    readonly file: string;
    readonly workload: string;
};

const metricSummarySchema = z.looseObject({ count: z.number(), minimum: z.number().nullable() }).readonly();
const metricsSchema = z.record(z.string(), metricSummarySchema).readonly();
const benchmarkSchema = z.looseObject({ metrics: metricsSchema }).readonly();
const caseIdSchema = z.looseObject({ title: z.string() }).readonly();
const caseSchema = z.looseObject({ id: caseIdSchema, benchmark: benchmarkSchema.nullable() }).readonly();
const summarySchema = z.looseObject({ passed: z.number() }).readonly();
const resultSchema = z
    .looseObject({
        runnerErrors: z.array(z.unknown()).readonly(),
        summary: summarySchema,
        perTest: z.array(caseSchema).readonly()
    })
    .readonly();
const recordSchema = z.looseObject({ result: resultSchema }).readonly();
export type PublishedBenchmarkResult = z.output<typeof resultSchema>;
export type PublishedBenchmarkMetrics = z.output<typeof metricsSchema>;

const processTimeoutMilliseconds = 120_000;
const publishedCommand = join('node_modules', '@overkill-dev', 'test', 'packages', 'test', 'overkill.entry-point.js');

async function executePublishedCommand(parameters: readonly string[]): Promise<void> {
    const completed = Promise.withResolvers<undefined>();
    execFile(
        process.execPath,
        [ publishedCommand, ...parameters ],
        { timeout: processTimeoutMilliseconds },
        function complete(error, stdout) {
            if (error === null) {
                completed.resolve(undefined);
            } else {
                completed.reject(new Error(`Published benchmark run failed.\n${stdout}`, { cause: error }));
            }
        }
    );
    await completed.promise;
}

function configSource(benchmark: PublishedBenchmark): string {
    return `
import { defineConfig } from '@overkill-dev/test/config';
import { createLineReporter } from '@overkill-dev/test/reporters';
export const config = defineConfig({
    profiles: {
        benchmark: {
            testFamily: 'benchmark',
            files: { include: [ ${JSON.stringify(benchmark.file)} ] },
            runRecords: { persist: 'always' },
            timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 55_000, hardMilliseconds: 60_000 }
        }
    },
    reporters: [ createLineReporter() ],
    runtimeStateDir: ${JSON.stringify(join(benchmark.directory, 'state'))}
});
`;
}

async function readOnlyRunRecord(directory: string): Promise<PublishedBenchmarkResult> {
    const runs = join(directory, 'state', 'runs');
    const files = await readdir(runs);
    const [ record, ...others ] = files.filter(function isRecord(name) {
        return name.endsWith('.json');
    });
    if (record === undefined || others.length > 0) {
        throw new Error('Expected exactly one run record.');
    }
    const content = await readFile(join(runs, record), 'utf8');
    const { result } = recordSchema.parse(JSON.parse(content));
    return result;
}

export async function runPublishedBenchmark(benchmark: PublishedBenchmark): Promise<PublishedBenchmarkResult> {
    const config = join(benchmark.directory, 'overkill.config.mjs');
    await writeFile(config, configSource(benchmark));
    const selection = [ '--profile', 'benchmark', '--order', 'lexical', '--filter', `workload=${benchmark.workload}` ];
    await executePublishedCommand([ 'bench', 'run', '--config', config, ...selection ]);
    return await readOnlyRunRecord(benchmark.directory);
}
