import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
    type CompositeAssertionReturn,
    type CompositeCheckBuilder,
    defineCompositeAssertion
} from '@overkill-dev/test/assert';

import { table, suite } from '@overkill-dev/test';

import type { RunResult } from '../../packages/engine/engine.entry-point.ts';
import {
    replayWitnessRunner as orchestrator,
    replayWitnessAuthoringUrl as replayAuthoringUrl,
    replayWitnessPropertyUrl as replayPropertyUrl,
    replayWitnessThroughCli
} from '../../test-support/replay-witness-fixture.ts';
import { integrationSdkEntryPoint } from '../../test-support/integration-sdk.ts';
import {
    type ReplayProject,
    replayProject,
    writeReplayCase
} from '../../test-support/replay-project-fixture.ts';

const modelEntryPoint = integrationSdkEntryPoint('model/model.entry-point');
const modelUrl = modelEntryPoint.href;

const directModelTitle = 'direct model contract';
const nestedModelTitle = 'nested model contract';
const modelTitles = [ directModelTitle, nestedModelTitle ] as const;
type ModelTitle = typeof modelTitles[number];
type SavedModelWitness = { readonly title: ModelTitle; readonly file: string; };

function modelSource(mode: 'capture' | 'invalid' | 'replay'): string {
    const invocation = `{
        initial: () => 0,
        commands() { throw new Error('unexpected generation'); },
        transition(state, operation) {
            return ${mode === 'invalid' ? 'operation === 3' : 'false'}
                ? {kind: 'disabled'} : {kind: 'enabled', state: state + operation};
        },
        length: {minLength: 0, maxLength: 0}, codec: null,
        examples: ${mode === 'capture' ? '[() => [1, 2, 3]]' : '[]'}, coverage: [],
        create(sample) {
            const operations = [];
            sample.cleanup(() => {
                if (JSON.stringify(operations) !== '[1,2,3]') throw new Error('incorrect executed trace');
            });
            return operations;
        },
        run(operation, system) { system.push(operation); },
        check(state, system, sample) {
            sample.assert.equal(system.reduce((sum, value) => sum + value, 0), state);
            if (system.length === 3) sample.assert.fail({message: 'retained model mismatch'});
        }
    }`;
    const direct = `model({title: ${JSON.stringify(directModelTitle)}, settings: {}, ...${invocation}})`;
    const nested = `test(${JSON.stringify(nestedModelTitle)}, withProperties(async parent => {
            return await parent.forall({key: 'model', ...modelScenario(${invocation})});
        }))`;
    return [
        `import {model, modelScenario} from ${JSON.stringify(modelUrl)};`,
        `import {withProperties} from ${JSON.stringify(replayPropertyUrl)};`,
        `import {suite, test} from ${JSON.stringify(replayAuthoringUrl)};`,
        `export const testNode = suite("model trace targets", [${direct}, ${nested}]);`
    ]
        .join('\n');
}

const modelMismatchChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    result: RunResult
): CompositeAssertionReturn<'assert'> {
    return check.group([
        check.equal(result.summary.failed, 1),
        check.deepEqual(result.runnerErrors, []),
        check.includes(JSON.stringify(result.perTest), 'retained model mismatch'),
        check.equal(JSON.stringify(result).includes('incorrect executed trace'), false),
        check.equal(JSON.stringify(result).includes('unexpected generation'), false)
    ]);
};

async function captureModelWitnesses(
    project: ReplayProject
): Promise<readonly [direct: SavedModelWitness, nested: SavedModelWitness]> {
    await writeReplayCase(project, modelSource('capture'));
    const captured = await orchestrator.run(project.command);
    if (captured.summary.failed !== modelTitles.length || captured.runnerErrors.length > 0) {
        throw new Error('Expected both model contracts to capture failures.');
    }
    async function saveModelWitness(title: ModelTitle): Promise<SavedModelWitness> {
        const result = captured.perTest.find(function matchesModel(entry) {
            return entry.id.title === title;
        });
        const confirmedInvocation = result?.property?.invocations.find(function confirmed(invocation) {
            return invocation.confirmedWitness !== null;
        });
        const witness = confirmedInvocation?.confirmedWitness;
        if (witness?.case.title !== title) {
            throw new Error(`Expected a confirmed witness for ${title}.`);
        }
        const file = path.join(project.cwd, `${title.replaceAll(' ', '-')}.witness.json`);
        await writeFile(file, JSON.stringify(witness));
        return { title, file };
    }
    return await Promise.all([ saveModelWitness(directModelTitle), saveModelWitness(nestedModelTitle) ]);
}

const verifyCorpus = defineCompositeAssertion({
    name: 'verify corpus',
    async assert(check, project: ReplayProject, witnesses: readonly SavedModelWitness[]) {
        const profile = project.command.config.profiles.cases;
        if (profile === undefined) {
            return check.defined(profile);
        }

        if (profile.testFamily !== 'property') {
            throw new TypeError('Expected property profile.');
        }
        const regression = await orchestrator.run({
            ...project.command,
            config: {
                ...project.command.config,
                profiles: {
                    cases: {
                        ...profile,
                        corpus: {
                            ...profile.corpus,
                            checkedIn: witnesses.map(function file(witness) {
                                return witness.file;
                            })
                        }
                    }
                }
            }
        });
        const targets = modelTitles.map(function replayedModel(title) {
            const result = regression.perTest.find(function matchesModel(entry) {
                return entry.id.title === title;
            });
            const target = result?.property?.invocations.find(function corpusInvocation(invocation) {
                return (invocation.summary?.accounting.phases['checked-in-corpus'].executed ?? 0) > 0;
            });
            const model = check.annotated(title);
            const evidence = JSON.stringify(result ?? null);
            return model.group([
                model.equal(result?.verdict, 'fail'),
                model.includes(evidence, 'retained model mismatch'),
                model.false(evidence.includes('incorrect executed trace')),
                model.false(evidence.includes('unexpected generation')),
                model.partialDeepEqual(target ?? {}, {
                    summary: { accounting: { phases: { exploration: { executed: 0 } } } }
                })
            ]);
        });
        return check.group([
            check.deepEqual(regression.runnerErrors, []),
            check.equal(regression.summary.failed, modelTitles.length),
            ...targets
        ]);
    }
});

const verifyReplay = defineCompositeAssertion({
    name: 'verify replay',
    async assert(check, project: ReplayProject, { file, title }: SavedModelWitness) {
        const result = await orchestrator.replayWitness({
            diagnosticVolume: 'bounded',
            debug: { mode: 'off', selectors: [] },
            cwd: project.cwd,
            config: project.command.config,
            signal: null,
            path: file,
            profile: 'cases'
        });
        const initialChecks = modelMismatchChecks(check.annotated('model mismatch'), result);
        const cli = await replayWitnessThroughCli(project, file);
        const replayed = result.perTest.map(function modelName(entry) {
            return entry.id.title;
        });
        return check.group([
            initialChecks,
            check.deepEqual(replayed, [ title ]),
            check.equal(cli.code, 1),
            check.includes(cli.output, 'retained model mismatch')
        ]);
    }
});

const verifyInvalidTrace = defineCompositeAssertion({
    name: 'verify invalid trace',
    async assert(check, project: ReplayProject, { file, title }: SavedModelWitness) {
        const invalid = await orchestrator.replayWitness({
            diagnosticVolume: 'bounded',
            debug: { mode: 'off', selectors: [] },
            cwd: project.cwd,
            config: project.command.config,
            signal: null,
            path: file,
            profile: 'cases'
        });
        const replayed = invalid.perTest.map(function modelName(entry) {
            return entry.id.title;
        });
        return check.group([
            check.deepEqual(replayed, [ title ]),
            check.includes(JSON.stringify(invalid.perTest), 'Model trace contains a disabled operation at index 2.'),
            check.equal(JSON.stringify(invalid).includes('incorrect executed trace'), false)
        ]);
    }
});

export const testNode = suite(
    'runner model contracts',
    [ table({
        title: 'replays model traces',
        cases: [ 'in-process', 'supervised-process' ] as const,
        caseTitle(processModel) {
            return processModel;
        },
        async test(scope) {
            const project = await replayProject(scope.cleanup, {
                testFamily: 'property',
                files: { include: [ 'case.test.ts' ] },
                execution: { processModel: scope.parameters, scheduling: 'serial' },
                property: { newTrials: 1, maxAutomaticEdges: 0, maxExhaustiveValues: 0, maxSize: 0 },
                timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 5000, hardMilliseconds: 10_000 }
            });
            const [ direct, nested ] = await captureModelWitnesses(project);
            await writeReplayCase(project, modelSource('replay'));
            for (const witness of [ direct, nested ]) {
                await scope.assert(verifyReplay, project, witness);
            }
            await scope.assert(verifyCorpus, project, [ direct, nested ]);
            await writeReplayCase(project, modelSource('invalid'));
            for (const witness of [ direct, nested ]) {
                await scope.assert(verifyInvalidTrace, project, witness);
            }
            return scope.assert.collect();
        }
    }) ]
);
