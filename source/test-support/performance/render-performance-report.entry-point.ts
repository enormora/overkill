import { readFile } from 'node:fs/promises';
import { z } from 'zod/v4';
import { createReportingContext } from '../../engine/reporting-context.ts';
import { createBenchmarkHtmlReporter } from '../../reporters/benchmark-html-reporter.ts';
import { parseRunResult } from '../../run/run-result-schema.ts';
import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

const argumentOffset = 2;
const argumentsSchema = z.tuple([ z.string().min(1), z.string().min(1) ]);
const recordSchema = z.object({
    id: z.string().min(1),
    startedAt: z.iso.datetime({ offset: true }),
    status: z.literal('completed'),
    detail: z.literal('detailed'),
    request: z.object({ profile: z.literal('performance') }),
    result: z.unknown(),
    facts: z.record(z.string(), z.unknown()).nullable()
});

const [ outputFile, inputFile ] = argumentsSchema.parse(process.argv.slice(argumentOffset));
const data = await readFile(inputFile, 'utf8');
const record = recordSchema.parse(JSON.parse(data));
const reporter = createBenchmarkHtmlReporter({ outputFile })(createReportingContext({ projectRoot: null }));
await reporter.onResult({
    context: { id: record.id, startedAt: record.startedAt, facts: record.facts },
    result: parseRunResult(record.result)
});
