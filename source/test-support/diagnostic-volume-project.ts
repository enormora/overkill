import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { TestScope } from '@overkill-dev/test';
import { z } from 'zod/v4';
import type { ProjectHistoryPolicy } from '../config/history-policy.ts';
import { diagnosticVolumeSchema, type DiagnosticVolume } from '../engine/diagnostic-volume.ts';
import type { ProjectProfileConfig } from '../packages/run/run.entry-point.ts';
import { integrationSdkEntryPoint } from './integration-sdk.ts';
import {
    createReplayProject,
    executeCheckoutReplayCli,
    writeReplayCase,
    type ReplayProject
} from './replay-project-fixture.ts';

export const printedBytes = 3_145_728;
export const responseBodyBytes = 20_000;
export const boundedTestView = 'bounded test view';

const attachmentContentSchema = z.looseObject({ text: z.string().default('') });
const artifactPayloadSchema = z.looseObject({
    kind: z.string(),
    text: z.string().default(''),
    stream: z.string().nullable().default(null),
    truncated: z.boolean().default(false),
    name: z.string().nullable().default(null),
    content: attachmentContentSchema.nullable().default(null)
});
const artifactSchema = z.object({ payload: artifactPayloadSchema });
const testResultSchema = z.object({ verdict: z.string() });
const volumeSchema = z.object({ diagnosticVolume: diagnosticVolumeSchema });
const recordSchema = z.object({
    id: z.string(),
    request: volumeSchema,
    facts: volumeSchema,
    result: z.object({ perTest: z.array(testResultSchema), artifacts: z.array(artifactSchema) }).readonly()
})
    .readonly();
type DiagnosticRecord = z.output<typeof recordSchema>;

export type RetainedDiagnostics = {
    readonly id: string;
    readonly requested: DiagnosticVolume;
    readonly recorded: DiagnosticVolume;
    readonly verdicts: readonly string[];
    readonly printedBytes: number;
    readonly outputTruncated: boolean;
    readonly httpTranscript: string;
    readonly terminalBytes: number;
};

export type DiagnosticProcessModel = 'supervised-process' | 'worker-pool';

function diagnosticProfile(processModel: DiagnosticProcessModel): ProjectProfileConfig {
    return {
        testFamily: 'integration',
        files: { include: [ 'case.test.ts' ] },
        execution: { processModel, scheduling: 'serial' },
        timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 40_000, hardMilliseconds: 50_000 }
    };
}

export async function diagnosticVolumeProject(
    cleanup: TestScope['cleanup'],
    processModel: DiagnosticProcessModel,
    history: ProjectHistoryPolicy
): Promise<ReplayProject> {
    return await createReplayProject(cleanup, diagnosticProfile(processModel), function configureHistory(config) {
        return `export const config = { ...${config}, history: ${JSON.stringify(history)} };`;
    });
}

function importLine(names: string, moduleName: string): string {
    const { href } = integrationSdkEntryPoint(moduleName);
    return `import { ${names} } from ${JSON.stringify(href)};`;
}

export async function writePrintingCase(project: ReplayProject): Promise<void> {
    await writeReplayCase(
        project,
        `${importLine('test', 'test/test.entry-point')}
export const testNode = test('prints a large report', async scope => {
    await new Promise(resolve => process.stdout.write('x'.repeat(${printedBytes}), resolve));
    scope.assert.fail();
    return scope.assert.collect();
});`
    );
}

export async function writeHttpCase(project: ReplayProject): Promise<void> {
    await writeReplayCase(
        project,
        `${importLine('test', 'test/test.entry-point')}
${importLine('createSimulatedHttpServerResource, withResource', 'test/resources.entry-point')}
${importLine('defineSimulatedHttpServer', 'simulation/simulation.entry-point')}
const api = createSimulatedHttpServerResource({
    simulation: defineSimulatedHttpServer({
        name: 'api',
        scenarios: { default: { title: 'ready' } },
        handle: () => new Response('y'.repeat(${responseBodyBytes}))
    }),
    address: { kind: 'loopback', port: 0 }
});
export const testNode = test('receives a large response', withResource(api, async scope => {
    const response = await fetch(scope.resources.api.baseUrl);
    await response.text();
    const [ [ , exchange ] ] = scope.resources.api.transcript.entries;
    if (exchange.outcome.response.body.bytes.byteLength === 16384) {
        await new Promise(resolve => process.stdout.write('${boundedTestView}', resolve));
    }
    scope.assert.fail();
    return scope.assert.collect();
}));`
    );
}

function retainedDiagnostics(record: DiagnosticRecord, terminalBytes: number): RetainedDiagnostics {
    const payloads = record.result.artifacts.map(function artifactPayload(artifact) {
        return artifact.payload;
    });
    const output = payloads.filter(function isStandardOutput(payload) {
        return payload.kind === 'captured-output' && payload.stream === 'stdout';
    });
    const transcript = payloads.find(function isHttpTranscript(payload) {
        return payload.name === 'http-transcript';
    });
    return {
        id: record.id,
        requested: record.request.diagnosticVolume,
        recorded: record.facts.diagnosticVolume,
        verdicts: record.result.perTest.map(function verdict(entry) {
            return entry.verdict;
        }),
        printedBytes: output.reduce(function addText(bytes, payload) {
            return bytes + payload.text.length;
        }, 0),
        outputTruncated: output.some(function wasTruncated(payload) {
            return payload.truncated;
        }),
        httpTranscript: transcript?.content?.text ?? '',
        terminalBytes
    };
}

async function newestRecord(project: ReplayProject): Promise<string | null> {
    const directory = path.join(project.cwd, '.overkill', 'runs');
    const names = await readdir(directory);
    const newest = names
        .filter(function isRecord(name) {
            return name.endsWith('.json');
        })
        .toSorted(function oldestFirst(left, right) {
            return left.localeCompare(right);
        })
        .at(-1);
    return newest === undefined ? null : await readFile(path.join(directory, newest), 'utf8');
}

export async function runForDiagnostics(
    project: ReplayProject,
    args: readonly string[]
): Promise<RetainedDiagnostics> {
    const { output } = await executeCheckoutReplayCli(project, args);
    const text = await newestRecord(project);
    const record = recordSchema.safeParse(text === null ? null : JSON.parse(text));
    if (!record.success) {
        throw new Error(`Expected a completed run record.\n${output.slice(0, 4000)}`, { cause: record.error });
    }
    return retainedDiagnostics(record.data, output.length);
}
