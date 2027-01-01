import { readFile } from 'node:fs/promises';
import { createBenchmarkHtmlReporter } from '@overkill-dev/test/reporters';
import { z } from 'zod/v4';
import { createReportingContext } from '../../engine/reporting-context.ts';
import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

const argumentOffset = 2;
const argumentsSchema = z.tuple([ z.string().min(1), z.string().min(1) ]);
type PublishedReporter = ReturnType<ReturnType<typeof createBenchmarkHtmlReporter>>;
type PublishedRunResult = Parameters<PublishedReporter['onResult']>[0]['result'];

const publishedResultSchema = z.custom<PublishedRunResult>(function isRunResult(value) {
    return z.looseObject({ perTest: z.array(z.unknown()) }).safeParse(value).success;
});
const recordSchema = z.object({
    id: z.string().min(1),
    startedAt: z.iso.datetime({ offset: true }),
    status: z.literal('completed'),
    detail: z.literal('detailed'),
    request: z.object({ profile: z.literal('performance') }),
    result: publishedResultSchema,
    facts: z.record(z.string(), z.unknown()).nullable()
});

const [ outputFile, inputFile ] = argumentsSchema.parse(process.argv.slice(argumentOffset));
const data = await readFile(inputFile, 'utf8');
const record = recordSchema.parse(JSON.parse(data));
const reporter = createBenchmarkHtmlReporter({ outputFile })(createReportingContext({ projectRoot: null }));
await reporter.onResult({
    context: { id: record.id, startedAt: record.startedAt, facts: record.facts },
    result: record.result
});
