import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { table, type TestScope, suite, test } from '@overkill-dev/test';

import { propertyCorpusEntry } from '../../../test-support/property-corpus.ts';
import { replayProject, type ReplayProject } from '../../../test-support/replay-project-fixture.ts';
import type { PreparedReplay } from '../../../run/replay-types.ts';
import { prepareWitnessReplay, preparePropertyReplay } from '../../../run/witness-replay-preparation.ts';
import { normalizeConfig, type ReplayWitnessCommand } from '../../../packages/run/run.entry-point.ts';

async function witnessProject(cleanup: TestScope['cleanup']): Promise<ReplayProject> {
    const project = await replayProject(cleanup, {
        testFamily: 'property',
        files: { include: [ 'laws.ts' ] },
        execution: { processModel: 'in-process', scheduling: 'serial' }
    });
    return project;
}
async function prepareInput(project: ReplayProject, file: string): Promise<PreparedReplay> {
    return await prepareWitnessReplay({
        diagnosticVolume: 'bounded',
        debug: { mode: 'off', selectors: [] },
        cwd: project.cwd,
        config: project.command.config,
        signal: null,
        path: file,
        profile: 'cases'
    });
}
async function writeWitness(project: ReplayProject, file: string, witness: unknown): Promise<void> {
    const absolute = path.join(project.cwd, file);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, JSON.stringify(witness));
}
function profileCommand(config: ReplayWitnessCommand['config'], profile: string | null): ReplayWitnessCommand {
    return {
        cwd: process.cwd(),
        config,
        engine: { kind: 'default' },
        request: {
            diagnosticVolume: 'bounded',
            debug: { mode: 'off', selectors: [] },
            path: 'missing.witness.json',
            profile,
            seed: { value: null },
            capture: 'buffered',
            record: false,
            timingCollection: 'profile-default'
        }
    };
}
export const testNode = suite('witness input preparation', [
    table({
        title: 'rejects invalid replay sources',
        cases: [ null, '/absolute.ts', '../outside.ts' ],
        caseTitle: String,
        async test(scope) {
            const file = scope.parameters;

            const project = await witnessProject(scope.cleanup);
            await writeWitness(project, 'input.json', {
                ...propertyCorpusEntry,
                case: { ...propertyCorpusEntry.case, file }
            });
            await scope.assert.rejects(async function rejectSource() {
                await prepareInput(project, 'input.json');
            }, { message: 'Witness must identify a project-relative source module.' });
            return scope.assert.collect();
        }
    }),
    test('rejects an unavailable source module', async function (scope) {
        const project = await witnessProject(scope.cleanup);
        await writeWitness(project, 'input.json', propertyCorpusEntry);
        const source = path.join(project.cwd, 'laws.ts');
        await scope.assert.rejects(async function missingSource() {
            await prepareInput(project, 'input.json');
        }, {
            message: `Recorded source is unavailable: ${source}: Error: ENOENT: ` +
                `no such file or directory, realpath '${source}'`
        });
        return scope.assert.collect();
    }),
    table({
        title: 'retains witness input validation outcomes',
        cases: [ true, false ],
        caseTitle(parentDirectory) {
            return parentDirectory
                ? 'rejects a source link to the parent directory'
                : 'rejects a source link outside the project';
        },
        async test(scope) {
            const parentDirectory = scope.parameters;

            const project = await witnessProject(scope.cleanup);
            const external = await witnessProject(scope.cleanup);
            await writeFile(path.join(external.cwd, 'outside.ts'), 'throw new Error("must not import");');
            await symlink(
                parentDirectory ? path.dirname(project.cwd) : path.join(external.cwd, 'outside.ts'),
                path.join(project.cwd, 'laws.ts')
            );
            await writeWitness(project, 'input.json', propertyCorpusEntry);
            await scope.assert.rejects(async function rejectEscape() {
                await prepareInput(project, 'input.json');
            }, { message: 'Recorded source escapes the replay project: laws.ts' });
            return scope.assert.collect();
        }
    }),
    test('rejects a missing witness file', async function (scope) {
        const project = await witnessProject(scope.cleanup);
        await scope.assert.rejects(async function missingWitness() {
            await prepareInput(project, 'missing.json');
        }, { message: `Cannot read replay input: ${path.join(project.cwd, 'missing.json')}` });
        return scope.assert.collect();
    }),
    test('rejects malformed witness JSON', async function (scope) {
        const project = await witnessProject(scope.cleanup);
        await writeFile(path.join(project.cwd, 'input.json'), '{');
        await scope.assert.rejects(async function malformedWitness() {
            await prepareInput(project, 'input.json');
        }, { message: `Cannot read replay input: ${path.join(project.cwd, 'input.json')}` });
        return scope.assert.collect();
    }),
    test('rejects an unsupported witness version', async function (scope) {
        const project = await witnessProject(scope.cleanup);
        await writeWitness(project, 'input.json', { ...propertyCorpusEntry, version: 99 });
        await scope.assert.rejects(async function unsupportedWitness() {
            await prepareInput(project, 'input.json');
        }, { message: 'Replay input is incompatible or incomplete.' });
        return scope.assert.collect();
    }),
    table({
        title: 'retains replay source identity',
        cases: [
            { file: '.overkill/runs/retained-run/witnesses/input.json', source: 'retained-run' },
            { file: '.overkill/runs/standalone', source: null },
            { file: 'input.json', source: null }
        ],
        caseTitle(entry) {
            return entry.file;
        },
        async test(scope) {
            const project = await witnessProject(scope.cleanup);
            await writeFile(path.join(project.cwd, 'laws.ts'), 'throw new Error("must not import");');
            await writeWitness(project, scope.parameters.file, propertyCorpusEntry);
            const prepared = await prepareInput(project, scope.parameters.file);
            scope.assert.partialDeepEqual(prepared.replay, { kind: 'witness', sourceRunId: scope.parameters.source });
            scope.assert.deepEqual(prepared.command.request.paths, [ 'laws.ts' ]);
            scope.assert.equal(prepared.command.request.seed.value, 42n);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects invalid replay witnesses',
        cases: [
            {
                title: 'rejects profile inference without a property profile',
                config: normalizeConfig({}),
                profile: null
            },
            {
                title: 'rejects ambiguous property profiles',
                config: normalizeConfig({
                    profiles: {
                        first: { testFamily: 'property', files: { include: [ 'laws.ts' ] } },
                        second: { testFamily: 'property', files: { include: [ 'laws.ts' ] } }
                    }
                }),
                profile: null
            },
            { title: 'rejects an unknown explicit replay profile', config: normalizeConfig({}), profile: 'missing' }
        ],
        caseTitle(entry) {
            return entry.title;
        },
        async test(scope) {
            const entry = scope.parameters;

            await scope.assert.rejects(async function rejectProfile() {
                await preparePropertyReplay(profileCommand(entry.config, entry.profile));
            }, { message: 'Select a configured replay profile with --profile.' });
            return scope.assert.collect();
        }
    })
]);
