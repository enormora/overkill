import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestScope } from '@overkill-dev/test';
import type { RunResult } from '../packages/engine/engine.entry-point.ts';
import type { ProjectProfileConfig, RunOrchestrator } from '../packages/run/run.entry-point.ts';
import { integrationSdkCli, integrationSdkEntryPoint } from './integration-sdk-build.ts';
import { executeCheckoutOverkillCommand } from './overkill-command-fixture.ts';
import {
    createReplayProject,
    executeReplayWitnessCli,
    type ReplayCliOutput,
    type ReplayProject,
    replayProject,
    writeReplayCase
} from './replay-project-fixture.ts';

const runSdk = integrationSdkEntryPoint('run/run.entry-point');
const { orchestrator } = await import(runSdk.href) as { readonly orchestrator: RunOrchestrator; };
export const replayWitnessRunner = orchestrator;
export const replayWitnessAuthoringUrl = integrationSdkEntryPoint('test/test.entry-point').href;
export const replayWitnessPropertyUrl = integrationSdkEntryPoint('test/property.entry-point').href;

export async function replayWitnessThroughCli(project: ReplayProject, file: string): Promise<ReplayCliOutput> {
    return await executeReplayWitnessCli(project, file, integrationSdkCli);
}

export type SavedReplayWitness = { readonly title: string; readonly file: string; };

export async function captureReplayWitnesses(
    project: ReplayProject,
    source: string,
    titles: readonly string[]
): Promise<{ readonly result: RunResult; readonly witnesses: readonly SavedReplayWitness[]; }> {
    await writeReplayCase(project, source);
    const result = await replayWitnessRunner.run(project.command);
    const witnesses = await Promise.all(titles.map(async function saveWitness(title, index) {
        const entry = result.perTest.find(function matchesTitle(candidate) {
            return candidate.id.title === title;
        });
        const witness = entry?.property?.invocations[0]?.confirmedWitness;
        if (witness?.case.title !== title) {
            throw new Error(`Expected a confirmed replay witness for ${title}.`);
        }
        const file = join(project.cwd, `comparison-${index}.witness.json`);
        await writeFile(file, JSON.stringify(witness));
        return { title, file };
    }));
    return { result, witnesses };
}

export async function runReplayWitnessCommand(project: ReplayProject, file: string): Promise<ReplayCliOutput> {
    if (project.command.config.profiles.cases?.execution.processModel !== 'supervised-process') {
        return await replayWitnessThroughCli(project, file);
    }
    const result = await executeCheckoutOverkillCommand(
        [ 'replay-witness', file, '--profile', 'cases' ],
        { cwd: project.cwd }
    );
    return { code: result.code, output: result.stdout + result.stderr };
}

export async function replayContractProject(
    cleanup: TestScope['cleanup'],
    profile: ProjectProfileConfig
): Promise<ReplayProject> {
    if (profile.execution?.processModel !== 'supervised-process') {
        return await replayProject(cleanup, profile);
    }
    return await createReplayProject(cleanup, profile, function renderConfig(config) {
        return `import {defineReporter} from ${
            JSON.stringify(integrationSdkEntryPoint('engine/engine.entry-point').href)
        };
            const memory = defineReporter(() => ({
                kind: 'real-time', name: 'replay-memory', sinks: [{kind: 'memory'}],
                dispose: null, onEvent() {}, onFinish: null
            }));
            export const config = {...${config}, reporters: [memory]};`;
    });
}
