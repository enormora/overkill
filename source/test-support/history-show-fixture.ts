import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RunRecordArtifact } from '../run/run-record-outcomes.ts';
import { recordedRunResult } from '../run/run-record-result.ts';
import { mergeRecordFixture } from './merge-record-fixture.ts';
import { runResultFactory } from './run-result-factory.ts';

type InspectionFixture = {
    readonly runtimeStateDir: string;
    readonly file: string;
    readonly index: string;
    readonly source: string;
};

const retainedArtifact: RunRecordArtifact = {
    id: {
        subtype: 'attachment',
        attempt: null,
        scope: { kind: 'run' },
        runtimes: [],
        workload: null,
        familyVariant: null,
        sequence: 0
    },
    source: 'native',
    payload: {
        kind: 'runtime-attachment',
        name: 'binary evidence',
        mediaType: 'application/octet-stream',
        capturedAtMicroseconds: 1,
        producer: { kind: 'case' },
        capture: 'opt-in',
        content: {
            kind: 'file',
            path: '.overkill/attachment.bin',
            byteLength: 3,
            completion: { kind: 'incomplete', reason: 'interrupted' }
        }
    }
};

const omittedArtifact: RunRecordArtifact = {
    ...retainedArtifact,
    id: { ...retainedArtifact.id, sequence: 1 },
    payload: {
        kind: 'runtime-attachment',
        name: 'omitted evidence',
        mediaType: 'application/octet-stream',
        capturedAtMicroseconds: 1,
        producer: { kind: 'case' },
        capture: 'opt-in',
        content: { kind: 'omitted', reason: 'byte-limit', limit: 3 }
    }
};

const capturedOutput: RunRecordArtifact = {
    id: { ...retainedArtifact.id, subtype: 'log-capture', sequence: 2 },
    source: 'native',
    payload: {
        kind: 'captured-output',
        stream: 'stdout',
        capture: 'automatic',
        completeness: 'best-effort',
        byteLength: 13,
        capturedAtMicroseconds: 1,
        truncated: true,
        text: 'retained text'
    }
};

function serializeInspectionRecord(cwd: string): string {
    const persisted = mergeRecordFixture('retained', 1, 2);
    const now = new Date();
    const { runnerErrors } = recordedRunResult(runResultFactory.build({
        runnerErrors: [ { message: 'retained run error' } ]
    }));
    return JSON.stringify({
        ...persisted,
        facts: { ...persisted.facts, environment: { ...persisted.facts.environment, projectRoot: cwd } },
        startedAt: now.toISOString(),
        result: { ...persisted.result, runnerErrors, artifacts: [ retainedArtifact, omittedArtifact, capturedOutput ] }
    });
}

export async function prepareInspection(cwd: string): Promise<InspectionFixture> {
    const runtimeStateDir = path.join(cwd, '.overkill');
    const runs = path.join(runtimeStateDir, 'runs');
    const index = path.join(runtimeStateDir, 'history', 'index.json');
    await Promise.all([ mkdir(runs, { recursive: true }), mkdir(path.dirname(index), { recursive: true }) ]);
    await writeFile(index, 'corrupt index');
    await writeFile(path.join(runtimeStateDir, 'attachment.bin'), Uint8Array.of(0xFF, 0x00, 0xFF));
    const file = path.join(runs, 'retained.json');
    const source = serializeInspectionRecord(cwd);
    await writeFile(file, source);
    return { runtimeStateDir, file, index, source };
}

export async function readRecordedRunId(cwd: string): Promise<string> {
    const files = await readdir(path.join(cwd, '.overkill', 'runs'));
    const record = files.find(function (file) {
        return file.endsWith('.json');
    });
    if (record === undefined) {
        throw new Error('The run did not persist a record.');
    }
    return path.basename(record, '.json');
}

export async function writeFailingTest(cwd: string, titles: readonly string[]): Promise<string> {
    const config = {
        profiles: {
            unit: {
                testFamily: 'microtest',
                execution: { processModel: 'in-process', scheduling: 'serial' }
            }
        }
    };
    await writeFile(path.join(cwd, 'overkill.config.js'), `export const config = ${JSON.stringify(config)};`);
    const testEntry = new URL('../packages/test/test.entry-point.ts', import.meta.url);
    const testFile = path.join(cwd, 'example.ts');
    await writeFile(
        testFile,
        [
            `import { suite, test } from ${JSON.stringify(testEntry.href)};`,
            'function fail(scope) {',
            '    scope.assert.deepEqual({ nested: 2 }, { nested: 1 });',
            '    return scope.assert.collect();',
            '}',
            `const tests = ${JSON.stringify(titles)}.map((title) => test(title, fail));`,
            'export const testNode = tests.length === 1 ? tests[0] : suite("repeated", tests);'
        ]
            .join('\n')
    );
    return testFile;
}
