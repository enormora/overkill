import { readFile } from 'node:fs/promises';
import { table, suite, test } from '@overkill-dev/test';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { z } from 'zod/v4';
import { retainedWitnessFile } from '../../test-support/property-witness-fixture.ts';

import { defineReporter, parseWitnessFile, type RunResult } from '../../packages/engine/engine.entry-point.ts';
import {
    configPropertyProject,
    generatedConfigCase,
    generatedInput,
    typeAwareConfigCase
} from '../../test-support/config-property-fixture.ts';
import {
    writeReplayCase,
    type ReplayProject
} from '../../test-support/replay-project-fixture.ts';
import {
    replayWitnessRunner as orchestrator,
    replayWitnessThroughCli
} from '../../test-support/replay-witness-fixture.ts';

const trialPolicySchema = z.object({ newTrials: z.number() });
const casePolicySchema = z.object({ propertyPolicy: trialPolicySchema });
const propertyPolicyFacts = z.object({ cases: z.array(casePolicySchema) });
type SavedConfigFailure = { readonly file: string; readonly result: RunResult; };

const assertConfigWitness = defineCompositeAssertion({
    name: 'config witness',
    async assert(check, saved: SavedConfigFailure) {
        const confirmed = saved.result.perTest[0]?.property?.invocations[0]?.confirmedWitness;
        if (confirmed === undefined) {
            return check.defined(confirmed);
        }
        if (confirmed === null) {
            return check.notNull(confirmed);
        }
        const parsedContent: unknown = JSON.parse(await readFile(saved.file, 'utf8'));
        const checks = [
            check.deepEqual(parseWitnessFile(parsedContent), confirmed)
        ] as const;
        return check.group(checks);
    }
});

const replayConfigWitness = defineCompositeAssertion({
    name: 'replay config witness',
    async assert(check, project: ReplayProject, file: string) {
        const replay = await orchestrator.replayWitness({
            diagnosticVolume: 'bounded',
            debug: { mode: 'off', selectors: [] },
            cwd: project.cwd,
            config: project.command.config,
            signal: null,
            path: file,
            profile: 'cases'
        });
        const initialChecks = check.group([
            check.equal(replay.summary.failed, 1),
            check.deepEqual(replay.runnerErrors, []),
            check.false(JSON.stringify(replay).includes('generated during replay'))
        ]);
        const cli = await replayWitnessThroughCli(project, file);
        return check.group([
            initialChecks,
            check.equal(cli.code, 1),
            check.includes(cli.output, 'rule crashed'),
            check.false(cli.output.includes('generated during replay'))
        ]);
    }
});

export const testNode = suite('ESLint config properties in a property profile', [
    test('retains and replays generated config failures', async function (scope) {
        const failingCase = generatedConfigCase.replace(
            "[{rules: {'no-debugger': 'error'}}]",
            `[{
        plugins: {broken: {rules: {crash: {meta: {schema: []}, create() {
            return {Program() {throw new Error('rule crashed');}};
        }}}}}, rules: {'broken/crash': 'error'}
    }]`
        );
        const project = await configPropertyProject(scope.cleanup, failingCase);
        const result = await orchestrator.run(project.command);
        scope.assert.equal(result.summary.failed, 1);
        scope.assert.deepEqual(result.runnerErrors, []);
        const file = retainedWitnessFile(result, project.cwd);
        await scope.assert(assertConfigWitness, { file, result });
        await writeReplayCase(
            project,
            failingCase.replace(
                generatedInput,
                "gen.constant(null).map(() => {throw new Error('generated during replay');})"
            )
        );
        await scope.assert(replayConfigWitness, project, file);
        return scope.assert.collect();
    }),
    table({
        title: 'runs without file access after collection',
        cases: [
            { title: 'core rules', source: generatedConfigCase, passed: 1 },
            { title: 'type-aware rules', source: typeAwareConfigCase, passed: 3 }
        ],
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { source, passed } = scope.parameters;
            const { command } = await configPropertyProject(scope.cleanup, source);
            let appliedPolicy: unknown = null;
            const reporter = defineReporter(function observePropertyPolicy() {
                return {
                    kind: 'real-time',
                    name: 'applied property policy',
                    sinks: [ { kind: 'memory' } ],
                    onFinish: null,
                    dispose: null,
                    onEvent(event) {
                        if (event.kind === 'run-start') {
                            appliedPolicy = event.facts;
                        }
                    }
                };
            });
            const result = await orchestrator.run({
                ...command,
                config: { ...command.config, reporters: [ reporter ] }
            });
            const facts = propertyPolicyFacts.parse(appliedPolicy);
            scope.assert.deepEqual(result.runnerErrors, []);
            scope.assert.equal(facts.cases[0]?.propertyPolicy.newTrials, 2);
            scope.assert.deepEqual(
                [ result.summary.passed, result.summary.failed, result.summary.runtimePolicy ],
                [ passed, 0, 0 ]
            );
            return scope.assert.collect();
        }
    })
]);
