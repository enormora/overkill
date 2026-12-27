import { execFile } from 'node:child_process';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import { inspectRun, type InspectRunRequest, type RunInspectionEntry } from '../../../packages/run/run.entry-point.ts';
import {
    executeCheckoutReplayCli,
    replayProfile,
    replayProject,
    replayRecords,
    writeReplayCase,
    type ReplayProject
} from '../../../test-support/replay-project-fixture.ts';
import { integrationSdkCli, integrationSdkEntryPoint } from '../../../test-support/integration-sdk.ts';
import { executeCheckoutOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';

const replayAuthoringUrl = integrationSdkEntryPoint('test/test.entry-point').href;
const replayPropertyUrl = integrationSdkEntryPoint('test/property.entry-point').href;

async function replayShellCommand(command: string): Promise<{ readonly code: number; readonly output: string; }> {
    return await new Promise(function execute(resolve, reject) {
        const script = 'node_binary="$1"; overkill_binary="$2"; ' +
            `overkill() { "$node_binary" "$overkill_binary" "$@"; }; ${command}`;
        execFile(
            '/bin/sh',
            [ '-c', script, 'test', process.execPath, integrationSdkCli ],
            { timeout: 120_000 },
            function completed(error, stdout, stderr) {
                if (error === null || typeof error.code === 'number') {
                    resolve({ code: typeof error?.code === 'number' ? error.code : 0, output: stdout + stderr });
                } else {
                    reject(new Error('Could not launch the shell rerun.', { cause: error }));
                }
            }
        );
    });
}

const title = "can't (use | syntax) $HOME";
const ordinaryFailure = [
    `import {test} from ${JSON.stringify(replayAuthoringUrl)};`,
    `export const testNode = test(${JSON.stringify(title)}, scope => {`,
    '    scope.assert.equal(18, 19); return scope.assert.collect();',
    '});'
]
    .join('\n');

function rerunCommand(output: string): string {
    const prefix = '(POSIX sh): ';
    const line = output.split('\n').find(function rerun(candidate) {
        return candidate.includes(`${prefix}cd `);
    });
    if (line === undefined) {
        throw new Error('Expected a shell command for the failed case.');
    }
    return line.slice(line.indexOf(prefix) + prefix.length);
}

async function recordedRequest(project: ReplayProject): Promise<InspectRunRequest> {
    const [ record ] = await replayRecords(project);
    if (record === undefined) {
        throw new Error('Expected a run record.');
    }
    return { runId: record.id, runtimeStateDir: path.join(project.cwd, '.overkill'), projectRoot: project.cwd };
}

type DetailedInspection = {
    readonly failureFollowUp: readonly Extract<RunInspectionEntry, { readonly kind: 'follow-up'; }>['value'][];
    readonly artifacts: readonly Extract<RunInspectionEntry, { readonly kind: 'artifact'; }>[];
};

async function inspectDetailed(request: InspectRunRequest): Promise<DetailedInspection> {
    const inspected = await inspectRun({
        ...request,
        query: {
            work: [],
            attempts: [],
            failures: [],
            sections: [ 'artifacts' ],
            limit: 100,
            maxBytes: 32_768,
            cursor: null
        }
    });
    if (inspected.kind !== 'detailed') {
        throw new Error('Expected detailed evidence for the recorded failure.');
    }
    return {
        failureFollowUp: inspected.entries.flatMap(function select(entry) {
            return entry.kind === 'follow-up' ? [ entry.value ] : [];
        }),
        artifacts: inspected.entries.filter(function select(entry) {
            return entry.kind === 'artifact';
        })
    };
}

type CommandOutput = { readonly code: number; readonly output: string; };
type RerunEvidence = {
    readonly original: CommandOutput;
    readonly inspected: DetailedInspection;
    readonly history: CommandOutput;
    readonly command: string;
    readonly replayed: CommandOutput;
};

async function exerciseRerun(project: ReplayProject): Promise<RerunEvidence> {
    await writeReplayCase(project, ordinaryFailure);
    const original = await executeCheckoutReplayCli(project, [ 'run', '--profile', 'cases', '--record' ]);
    const command = rerunCommand(original.output);
    const request = await recordedRequest(project);
    const inspected = await inspectDetailed(request);
    const history = await executeCheckoutOverkillCommand([
        'history',
        'show',
        request.runId,
        '--section',
        'diffs',
        '--section',
        'artifacts'
    ], { cwd: project.cwd });
    const replayed = await replayShellCommand(command);
    return {
        original,
        inspected,
        history: { code: history.code, output: history.stdout + history.stderr },
        command,
        replayed
    };
}

const propertyFailure = [
    `import {property, gen} from ${JSON.stringify(replayPropertyUrl)};`,
    'export const testNode = property({title: "property", generator: gen.constant(8), test(value, scope) {',
    '    scope.assert.equal(value, 9); return scope.assert.collect();',
    '}});'
]
    .join('\n');

async function removeRetainedWitness(project: ReplayProject): Promise<DetailedInspection> {
    const request = await recordedRequest(project);
    const before = await inspectDetailed(request);
    const action = before.failureFollowUp[0]?.action;
    if (action?.kind !== 'replay-witness') {
        throw new Error('Expected replay guidance for the retained witness.');
    }
    await unlink(action.path);
    return await inspectDetailed(request);
}

export const testNode = suite('failure follow-up', [
    table({
        title: 'emits exact, shell-safe guidance and retains it for inspection',
        cases: [ 'in-process', 'supervised-process', 'worker-pool' ] as const,
        caseTitle(mode) {
            return mode;
        },
        async test(scope) {
            const project = await replayProject(scope.cleanup, replayProfile(scope.parameters));
            const { original, inspected, history, command, replayed } = await exerciseRerun(project);
            scope.assert.deepEqual([ original.code, inspected.failureFollowUp[0]?.action.kind ], [ 1, 'rerun' ]);
            scope.assert.equal(history.code, 0);
            scope.assert.includes(history.output, 'Historical run');
            scope.assert.includes(history.output, 'expected: 19');
            scope.assert.includes(history.output, command);
            scope.assert.equal(replayed.code, 1);
            scope.assert.includes(replayed.output, title);
            return scope.assert.collect();
        }
    }),
    test('prefers a retained property witness and falls back after it is removed', async function (scope) {
        const project = await replayProject(scope.cleanup, {
            testFamily: 'property',
            files: { include: [ 'case.test.ts' ] },
            execution: { processModel: 'in-process', scheduling: 'serial' },
            property: { newTrials: 1 }
        });
        await writeReplayCase(project, propertyFailure);
        const original = await executeCheckoutReplayCli(project, [ 'run', '--profile', 'cases', '--record' ]);
        scope.assert.equal(original.code, 1);
        scope.assert.includes(original.output, 'overkill replay-witness');
        scope.assert.false(original.output.includes('Rerun work'));
        const after = await removeRetainedWitness(project);
        scope.assert.equal(after.failureFollowUp[0]?.action.kind, 'rerun');
        scope.assert.true(after.artifacts.some(function unavailable(entry) {
            return entry.id.subtype === 'witness' && entry.availability === 'unavailable';
        }));
        return scope.assert.collect();
    }),
    test('omits a command for case-insensitive selection collisions', async function (scope) {
        const project = await replayProject(scope.cleanup, replayProfile('in-process'));
        await writeReplayCase(
            project,
            [
                `import {suite, test} from ${JSON.stringify(replayAuthoringUrl)};`,
                "export const testNode = suite('collisions', [",
                "    test('Hi', scope => { scope.assert.equal(1, 2); return scope.assert.collect(); }),",
                "    test({title: 'hi', annotations: {tags: ['alternate']}, body(scope) {",
                '        scope.assert.equal(2, 2); return scope.assert.collect();',
                '    }})',
                ']);'
            ]
                .join('\n')
        );
        const original = await executeCheckoutReplayCli(project, [
            'run',
            '--profile',
            'cases',
            '--filter',
            '!tag=alternate'
        ]);
        scope.assert.equal(original.code, 1);
        scope.assert.includes(original.output, 'selector matches 2 work items');
        scope.assert.false(original.output.includes('(POSIX sh): cd '));
        return scope.assert.collect();
    })
]);
