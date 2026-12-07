import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';

import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { table, suite } from '@overkill-dev/test';

import type { Config } from '../../config/config.ts';
import { readProcessEnvironment } from '../../run/node-host-readers.ts';
import { integrationSdkBuild, integrationSdkCli } from '../../test-support/integration-sdk-build.ts';

const supervisedCaptures = [ 'buffered', 'live', 'authored' ] as const;
const workerCaptures = [ 'buffered-and-authored', 'live' ] as const;
type CaptureMode = typeof supervisedCaptures[number] | typeof workerCaptures[number];
const executions = [
    { processModel: 'worker-pool', workerLifecycle: 'reuse' },
    { processModel: 'worker-pool', workerLifecycle: 'fresh-worker-per-unit' },
    { processModel: 'supervised-process' }
] as const;

function probeEnvironment(): ReturnType<typeof readProcessEnvironment> {
    const environment = readProcessEnvironment(process);
    const withoutWarnings = { ...environment, NODE_OPTIONS: '--disable-warning=PERM0004' };
    if (
        integrationSdkBuild === null || environment.NODE_COMPILE_CACHE !== undefined ||
        environment.NODE_DISABLE_COMPILE_CACHE === '1' || environment.NODE_V8_COVERAGE !== undefined
    ) {
        return withoutWarnings;
    }

    return { ...withoutWarnings, NODE_COMPILE_CACHE: resolvePath('target/integration-cli-compile-cache') };
}

async function runNode(args: readonly string[]): Promise<{ readonly stdout: string; readonly stderr: string; }> {
    return new Promise(function runProbe(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', integrationSdkCli, ...args ],
            { env: probeEnvironment() },
            function probeCompleted(error, stdout, stderr) {
                if (error !== null) {
                    reject(new Error(`${error.message}\n${stdout}\n${stderr}`, { cause: error }));
                    return;
                }
                resolve({ stdout, stderr });
            }
        );
    });
}

function probeConfig(
    directory: string,
    execution: typeof executions[number],
    capture: CaptureMode
): Config {
    const fixtures: [string, ...string[]] = [
        capture === 'authored'
            ? 'source/integration-tests/runtime/fixtures/integration-capture-controls-output.test.ts'
            : 'source/integration-tests/runtime/fixtures/integration-output.test.ts'
    ];
    if (capture === 'buffered-and-authored') {
        fixtures.push('source/integration-tests/runtime/fixtures/integration-cli-authored-output.test.ts');
    }

    return {
        runtimeStateDir: join(directory, 'state'),
        profiles: {
            probe: {
                testFamily: 'integration',
                timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 60_000, hardMilliseconds: 65_000 },
                execution,
                files: { include: fixtures }
            }
        }
    };
}

type CapturedRunOutputEvidence = {
    readonly runOutputProbeResult: { readonly stdout: string; readonly stderr: string; };
    readonly capture: CaptureMode;
};

const expectedStderr: Readonly<Record<CaptureMode, string>> = {
    authored: 'case stderr\n',
    buffered: '',
    'buffered-and-authored': 'authored standard error\n',
    live: 'case stderr\n'
};

const capturedRunOutput = defineCompositeAssertion({
    name: 'captured run output',
    assert(
        check,
        { runOutputProbeResult, capture }: CapturedRunOutputEvidence
    ) {
        const live = capture === 'live';
        const mixed = capture === 'buffered-and-authored';
        const count = mixed ? 2 : 1;
        return check.group([
            check.match(
                runOutputProbeResult.stdout,
                new RegExp(`Run passed · ${count} passed · [0-9.]+ (?:µs|ms|s)$`, 'mu')
            ),
            check.match(
                runOutputProbeResult.stdout,
                new RegExp(`^ {2}${count} executed · [0-9.]+ (?:µs|ms|s) execution · `, 'mu')
            ),
            check.equal(runOutputProbeResult.stdout.includes('collection stdout'), live),
            check.false(runOutputProbeResult.stdout.includes('authored collection output')),
            check.equal(runOutputProbeResult.stdout.includes('case stdout'), live || capture === 'authored'),
            check.equal(runOutputProbeResult.stdout.includes('authored standard output'), mixed),
            check.equal(runOutputProbeResult.stderr, expectedStderr[capture])
        ]);
    }
});

export const testNode = suite('Runner output capture', [
    table({
        title: 'forwards output according to capture mode and execution boundary',
        cases: executions.flatMap(function (execution) {
            const captures = execution.processModel === 'supervised-process' ? supervisedCaptures : workerCaptures;
            return captures.map(function (capture) {
                return { execution, capture };
            });
        }),
        caseTitle({ execution, capture }) {
            return `${JSON.stringify(execution)}, ${capture}`;
        },
        async test(scope) {
            const { execution, capture } = scope.parameters;

            const runOutputProbeDirectory = await mkdtemp(join(tmpdir(), 'overkill-output-'));
            scope.cleanup(async function removeProbe() {
                await rm(runOutputProbeDirectory, { recursive: true, force: true });
            });
            const runOutputProbeConfigPath = join(runOutputProbeDirectory, 'overkill.config.mjs');
            await writeFile(
                runOutputProbeConfigPath,
                `export const config = ${JSON.stringify(probeConfig(runOutputProbeDirectory, execution, capture))};\n`
            );
            const runOutputProbeResult = await runNode([
                'run',
                '--config',
                runOutputProbeConfigPath,
                '--profile',
                'probe',
                ...capture === 'live' ? [ '--no-capture' ] : []
            ]);
            scope.assert(capturedRunOutput, { runOutputProbeResult, capture });

            return scope.assert.collect();
        }
    })
]);
