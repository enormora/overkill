import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BenchmarkProfileReport } from '../engine/benchmark-profiling.ts';
import { benchmarkProfilingAdapter } from '../run/benchmark-profile-report.ts';
import { detailedInspectionRecordSchema } from '../run/merge-results-schema.ts';
import type { RunRecordArtifact } from '../run/run-record-outcomes.ts';
import { recordedRunResult } from '../run/run-record-result.ts';
import { historyWork } from './history-record-fixture.ts';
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
    const identities = [ historyWork, { ...historyWork, case: { ...historyWork.case, title: 'second example' } } ];
    const { runnerErrors, perTest } = recordedRunResult(runResultFactory.build({
        runnerErrors: [ { message: 'retained run error' } ],
        perTest: identities.map(function pass(workId) {
            return { id: workId.case, workId, outcome: { kind: 'pass' } };
        })
    }));
    return JSON.stringify({
        ...persisted,
        identities,
        facts: { ...persisted.facts, environment: { ...persisted.facts.environment, projectRoot: cwd } },
        startedAt: now.toISOString(),
        result: {
            ...persisted.result,
            runnerErrors,
            perTest,
            status: 'failed',
            artifacts: [ retainedArtifact, omittedArtifact, capturedOutput ]
        }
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

function profileReport(sequence: number, profiles: BenchmarkProfileReport['profiles']): RunRecordArtifact {
    return {
        id: { ...retainedArtifact.id, subtype: 'adapter', sequence },
        source: 'native',
        payload: { kind: 'adapter', adapter: benchmarkProfilingAdapter, facts: { version: 1, profiles } }
    };
}

export async function prepareProfileInspection(cwd: string): Promise<InspectionFixture> {
    const fixture = await prepareInspection(cwd);
    const record = detailedInspectionRecordSchema.parse(JSON.parse(fixture.source));
    const reason = 'Profile exceeded the remaining artifact storage limit.';
    const storageLimited = profileReport(3, [ {
        work: historyWork,
        kind: 'cpu',
        outcome: {
            status: 'incomplete',
            target: { kind: 'worker', pid: 1, threadId: 1, nodeVersion: '26' },
            window: { elapsedMilliseconds: 10, limitMilliseconds: 100 },
            path: null,
            reason
        }
    }, {
        work: { ...historyWork, case: { ...historyWork.case, title: 'other workload' } },
        kind: 'heap',
        outcome: { status: 'unavailable', reason: 'Other workload was not measured.' }
    } ]);
    const unavailable = profileReport(4, [ {
        work: historyWork,
        kind: 'heap',
        outcome: { status: 'unavailable', reason: 'Profiler unsupported.' }
    } ]);
    const source = JSON.stringify({
        ...record,
        kind: 'merged',
        lineage: [ { id: 'first', path: 'first.json' }, { id: 'second', path: 'second.json' } ],
        runtime: [ null, null ],
        versions: { engine: null, packages: {} },
        result: {
            ...record.result,
            artifacts: [ ...record.result?.artifacts ?? [], storageLimited, unavailable ]
        }
    });
    await writeFile(fixture.file, source);
    return { ...fixture, source };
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

const authoring = new URL('../packages/test/test.entry-point.ts', import.meta.url);

export async function writeFailingTest(
    cwd: string,
    titles: readonly string[],
    comparison: 'complete' | 'partial'
): Promise<string> {
    const config = {
        profiles: {
            unit: {
                testFamily: 'microtest',
                execution: { processModel: 'in-process', scheduling: 'serial' }
            }
        }
    };
    await writeFile(path.join(cwd, 'overkill.config.js'), `export const config = ${JSON.stringify(config)};`);
    const testFile = path.join(cwd, 'example.ts');
    await writeFile(
        testFile,
        [
            `import { suite, test } from ${JSON.stringify(authoring.href)};`,
            'function fail(scope) {',
            comparison === 'partial'
                ? '    scope.assert.deepEqual({ nested: 2 }, { nested: 1 });'
                : '    scope.assert.equal("actual", "expected");',
            '    return scope.assert.collect();',
            '}',
            `const tests = ${JSON.stringify(titles)}.map((title) => test(title, fail));`,
            'export const testNode = tests.length === 1 ? tests[0] : suite("repeated", tests);'
        ]
            .join('\n')
    );
    return testFile;
}

export async function writeMixedFailureProject(cwd: string): Promise<void> {
    const brief = new URL('../packages/reporter-brief/reporter-brief.entry-point.ts', import.meta.url);
    await writeFile(
        path.join(cwd, 'overkill.config.js'),
        [
            `import { createBriefReporter } from ${JSON.stringify(brief.href)};`,
            'export const config = { reporters: [createBriefReporter()], profiles: {',
            '    microtest: { testFamily: "microtest", execution: { processModel: "in-process" } }',
            '} };'
        ]
            .join('\n')
    );
    await writeFile(
        path.join(cwd, 'example.ts'),
        [
            `import { suite, test } from ${JSON.stringify(authoring.href)};`,
            'const prefix = "x".repeat(9000);',
            'const circular = [];',
            'circular.push(circular);',
            'const operands = [',
            '    ["repeat one", 1], ["repeat two", 1], ["distinct", 2],',
            '    ["long one", prefix + "hidden one"], ["long two", prefix + "hidden two"], ["cycle", circular]',
            '];',
            'export const testNode = suite("mixed failures", operands.map(([title, actual]) => test(title, (scope) => {',
            '    scope.assert.equal(actual, 0);',
            '    return scope.assert.collect();',
            '})));'
        ]
            .join('\n')
    );
}
