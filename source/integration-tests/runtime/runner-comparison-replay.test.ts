import { table, suite } from '@overkill-dev/test';
import {
    defineCompositeAssertion,
    type CompositeAssertionReturn,
    type CompositeCheckBuilder
} from '@overkill-dev/test/assert';

import {
    captureReplayWitnesses,
    replayWitnessRunner as orchestrator,
    replayContractProject as replayProject,
    runReplayWitnessCommand,
    type SavedReplayWitness
} from '../../test-support/replay-witness-fixture.ts';
import { checkedInCorpusChecks, capturedPropertyFailure } from '../../test-support/property-evidence-assertions.ts';
import { type ReplayProject, writeReplayCase } from '../../test-support/replay-project-fixture.ts';
import {
    comparisonReplaySource,
    comparisonReplayTitles,
    comparisonWitnessReplaySource
} from './support/comparison-replay-source.ts';

const verifyCorpus = defineCompositeAssertion({
    name: 'replays all comparison witnesses from the corpus',
    async assert(check, project: ReplayProject, witnesses: readonly SavedReplayWitness[]) {
        const profile = project.command.config.profiles.cases;
        if (profile?.testFamily !== 'property') {
            throw new TypeError('Expected property profile.');
        }
        const result = await orchestrator.run({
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
        return check.group([
            check.equal(result.summary.failed, witnesses.length),
            check.deepEqual(result.runnerErrors, []),
            ...witnesses.map(function corpusEvidence({ title }) {
                const entry = result.perTest.find(function matchesComparison(candidate) {
                    return candidate.id.title === title;
                });
                const comparison = check.annotated(title);
                return comparison.group([
                    comparison.equal(entry?.verdict, 'fail'),
                    checkedInCorpusChecks(comparison, entry)
                ]);
            })
        ]);
    }
});

type ReplayMode = 'fixed' | 'replay';

async function checkReplay(
    check: CompositeCheckBuilder<'assert'>,
    project: ReplayProject,
    witness: SavedReplayWitness,
    mode: ReplayMode
): Promise<CompositeAssertionReturn<'assert'>> {
    const { file, title } = witness;
    const fixed = mode === 'fixed';
    const result = await orchestrator.replayWitness({
        diagnosticVolume: 'bounded',
        debug: { mode: 'off', selectors: [] },
        cwd: project.cwd,
        config: project.command.config,
        signal: null,
        path: file,
        profile: 'cases'
    });
    const replayed = result.perTest.map(function comparisonName(entry) {
        return entry.id.title;
    });
    const evidence = JSON.stringify(result);
    const cli = await runReplayWitnessCommand(project, file);
    return check.group([
        check.deepEqual(replayed, [ title ]),
        check.deepEqual(result.runnerErrors, []),
        check.equal(result.summary.failed, fixed ? 0 : 1),
        check.equal(result.summary.passed, fixed ? 1 : 0),
        check.false(evidence.includes('unexpected generation')),
        check.false(evidence.includes('corrupted input')),
        check.equal(cli.code, fixed ? 0 : 1)
    ]);
}

const verifyReplays = defineCompositeAssertion({
    name: 'replays every comparison through the API and CLI',
    async assert(check, project: ReplayProject, witnesses: readonly SavedReplayWitness[], mode: ReplayMode) {
        const replays: CompositeAssertionReturn<'assert'>[] = [];
        for (const witness of witnesses) {
            await writeReplayCase(project, comparisonWitnessReplaySource(witness.title, mode));
            replays.push(await checkReplay(check.annotated(`${mode} ${witness.title}`), project, witness, mode));
        }
        return check.group([ check.notEmpty(witnesses), ...replays ]);
    }
});

export const testNode = suite('runner comparison replay contracts', [
    table({
        title: 'replays differential and linearizability inputs',
        cases: [ 'in-process', 'supervised-process' ] as const,
        caseTitle(processModel) {
            return processModel;
        },
        async test(scope) {
            const project = await replayProject(scope.cleanup, {
                testFamily: 'property',
                files: { include: [ 'case.test.ts' ] },
                execution: { processModel: scope.parameters, scheduling: 'serial' },
                property: { newTrials: 1, maxAutomaticEdges: 0, maxExhaustiveValues: 0 },
                timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 5000, hardMilliseconds: 10_000 }
            });
            const { witnesses, result } = await captureReplayWitnesses(
                project,
                comparisonReplaySource('capture'),
                comparisonReplayTitles
            );
            scope.assert(capturedPropertyFailure, result, comparisonReplayTitles.length);
            await writeReplayCase(project, comparisonReplaySource('replay'));
            await scope.assert(verifyCorpus, project, witnesses);
            await scope.assert(verifyReplays, project, witnesses, 'replay');
            await scope.assert(verifyReplays, project, witnesses, 'fixed');
            return scope.assert.collect();
        }
    })
]);
