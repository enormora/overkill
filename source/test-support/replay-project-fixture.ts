import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { TestScope } from '@overkill-dev/test';
import { normalizeConfig } from '../config/config.ts';
import type { ProjectProfileConfig, RunCommand } from '../packages/run/run.entry-point.ts';
import type { ReplayRunRecord } from '../run/replay-record-types.ts';

import { replayRecordSchema } from '../run/replay-record-schema.ts';
import { defaultRunRequest } from './run-command-factory.ts';
import { integrationSdkCli, integrationSdkEntryPoint } from './integration-sdk.ts';

const replayAuthoringEntryPoint = new URL('../packages/test/test.entry-point.ts', import.meta.url);
const replayPropertyEntryPoint = new URL('../packages/test/property.entry-point.ts', import.meta.url);
export const replayAuthoringUrl = replayAuthoringEntryPoint.href;
export const replayPropertyUrl = replayPropertyEntryPoint.href;
export type ReplayProject = { readonly cwd: string; readonly command: RunCommand; };
export async function createReplayProject(
    cleanup: TestScope['cleanup'],
    profile: ProjectProfileConfig,
    renderConfig: (config: string) => string
): Promise<ReplayProject> {
    await mkdir('target', { recursive: true });
    const cwd = await mkdtemp(path.join(process.cwd(), 'target/replay-'));
    cleanup(async function removeProject() {
        await rm(cwd, { recursive: true, force: true });
    });
    const source = { profiles: { cases: profile }, runtimeStateDir: '.overkill' };
    await writeFile(path.join(cwd, 'overkill.config.ts'), renderConfig(JSON.stringify(source)));
    return {
        cwd,
        command: {
            cwd,
            config: { ...normalizeConfig(source), reporters: [] },
            engine: { kind: 'default' },
            request: defaultRunRequest({ profile: 'cases', paths: [ 'case.test.ts' ], record: true, order: 'plan' })
        }
    };
}
export async function replayProject(
    cleanup: TestScope['cleanup'],
    profile: ProjectProfileConfig
): Promise<ReplayProject> {
    return await createReplayProject(cleanup, profile, function renderConfig(config) {
        return `export const config = ${config};`;
    });
}
export async function writeReplayCase(project: ReplayProject, source: string): Promise<void> {
    await writeFile(path.join(project.cwd, 'case.test.ts'), source);
}
export async function replayRecords(project: ReplayProject): Promise<readonly ReplayRunRecord[]> {
    const directory = path.join(project.cwd, '.overkill', 'runs');
    const names = await readdir(directory);
    return await Promise.all(
        names
            .filter(function json(name) {
                return name.endsWith('.json');
            })
            .map(async function read(name) {
                const fileContents = await readFile(path.join(directory, name), 'utf8');
                return replayRecordSchema.parse(JSON.parse(fileContents));
            })
    );
}
const maximumOutputBytes = 16_777_216;
export type ReplayCliOutput = { readonly code: number; readonly output: string; };

async function executeReplayCommand(
    binary: string,
    project: ReplayProject,
    args: readonly string[]
): Promise<ReplayCliOutput> {
    return await new Promise(function execute(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', binary, ...args ],
            { cwd: project.cwd, maxBuffer: maximumOutputBytes, timeout: 60_000 },
            function completed(error, stdout, stderr) {
                if (error === null) {
                    resolve({ code: 0, output: stdout + stderr });
                } else if (typeof error.code === 'number') {
                    resolve({ code: error.code, output: stdout + stderr });
                } else {
                    reject(new Error('Replay command failed to start.', { cause: error }));
                }
            }
        );
    });
}

export async function executeCheckoutReplayCli(
    project: ReplayProject,
    args: readonly string[]
): Promise<ReplayCliOutput> {
    return await executeReplayCommand(integrationSdkCli, project, args);
}

export async function executeReplayWitnessCli(
    project: ReplayProject,
    file: string,
    binary: string
): Promise<ReplayCliOutput> {
    return await executeReplayCommand(binary, project, [ 'replay-witness', file, '--profile', 'cases' ]);
}
export function replayProfile(processModel: 'in-process' | 'supervised-process' | 'worker-pool'): ProjectProfileConfig {
    const common = {
        files: { include: [ 'case.test.ts' ] as const },
        timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 5000, hardMilliseconds: 10_000 }
    };
    return processModel === 'worker-pool'
        ? { ...common, testFamily: 'integration', execution: { processModel, scheduling: 'serial', maxWorkers: 2 } }
        : { ...common, testFamily: 'microtest', execution: { processModel, scheduling: 'serial' } };
}
function renderReplayPassingCase(authoringUrl: string, title: string, passed: boolean): string {
    return `import {test} from ${JSON.stringify(authoringUrl)};
export const testNode = test(${JSON.stringify(title)}, scope => {
    scope.assert.equal(${String(passed)}, true); return scope.assert.collect();
});`;
}

export function replayPassingCase(title: string, passed: boolean): string {
    return renderReplayPassingCase(replayAuthoringUrl, title, passed);
}

export function checkoutReplayPassingCase(title: string, passed: boolean): string {
    return renderReplayPassingCase(integrationSdkEntryPoint('test/test.entry-point').href, title, passed);
}
