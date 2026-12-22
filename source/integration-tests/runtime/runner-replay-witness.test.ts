import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { table, type TestScope, suite, test } from '@overkill-dev/test';

import {
    replayWitnessRunner as orchestrator,
    replayWitnessAuthoringUrl as replayAuthoringUrl,
    replayWitnessPropertyUrl as replayPropertyUrl,
    replayWitnessThroughCli
} from '../../test-support/replay-witness-fixture.ts';
import {
    replayRecords,
    replayProject,
    writeReplayCase,
    type ReplayProject
} from '../../test-support/replay-project-fixture.ts';

function propertySource(nested: boolean, generating: boolean): string {
    const generator = generating
        ? 'gen.constant(42)'
        : "gen.constant(0).map(() => { throw new Error('generated during replay'); })";
    const invocation = `generator: ${generator}, test(value, sample) {
        sample.assert.equal(value, 0); return sample.assert.collect();
    }`;
    const nestedDeclaration = `test('retained property', withProperties(async parent => {
        const events = ['setup'];
        parent.cleanup(() => {
            if (events.at(-1) !== 'after') throw new Error('Enclosing cleanup lost continuation');
        });
        await parent.forall({ key: 'before', generator: gen.constant(7), test(value, sample) {
            events.push('before'); sample.assert.equal(value, 7); return sample.assert.collect();
        }});
        await parent.forall({key: 'retained', ${invocation}});
        events.push('after');
        parent.assert.includes(events, 'before');
        return parent.assert.collect();
    }))`;
    const declaration = nested
        ? nestedDeclaration
        : `property({title: 'retained property', ${invocation}})`;
    return [
        `import {test} from ${JSON.stringify(replayAuthoringUrl)};`,
        `import {property, withProperties, gen} from ${JSON.stringify(replayPropertyUrl)};`,
        `export const testNode = ${declaration};`
    ]
        .join('\n');
}
async function savedPropertyWitness(project: ReplayProject): Promise<string> {
    const result = await orchestrator.run(project.command);
    const witness = result
        .perTest[0]
        ?.property
        ?.invocations
        .find(function confirmed(invocation) {
            return invocation.confirmedWitness !== null;
        })
        ?.confirmedWitness;
    if (witness === undefined || witness === null) {
        throw new Error('Expected witness to satisfy defined.');
    }
    const file = 'retained.witness.json';
    await writeFile(path.join(project.cwd, file), JSON.stringify(witness));
    return file;
}
type RetainedPropertyProject = { readonly project: ReplayProject; readonly file: string; };
async function capturePropertyProject(
    cleanup: TestScope['cleanup'],
    nested: boolean,
    mode: 'in-process' | 'supervised-process'
): Promise<RetainedPropertyProject> {
    const project = await replayProject(cleanup, {
        testFamily: 'property',
        files: { include: [ 'case.test.ts' ] },
        execution: { processModel: mode, scheduling: 'serial' },
        timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 5000, hardMilliseconds: 10_000 },
        property: { newTrials: 1 }
    });
    await writeReplayCase(project, propertySource(nested, true));
    const file = await savedPropertyWitness(project);
    return { project, file };
}

async function retainedPropertyProject(
    cleanup: TestScope['cleanup'],
    nested: boolean,
    mode: 'in-process' | 'supervised-process'
): Promise<RetainedPropertyProject> {
    const captured = await capturePropertyProject(cleanup, nested, mode);
    await writeReplayCase(captured.project, propertySource(nested, false));
    return captured;
}

function nestedReplayCase(body: string): string {
    return `
import {test} from ${JSON.stringify(replayAuthoringUrl)};
import {withProperties, gen} from ${JSON.stringify(replayPropertyUrl)};
export const testNode = test('retained property', withProperties(async parent => {
    ${body}
    return parent.assert.collect();
}));`;
}

export const testNode = suite('witness replay through public surfaces', [
    table({
        title: 'rejects nested witness targets',
        cases: [ 'in-process', 'supervised-process' ] as const,
        caseTitle(mode) {
            return mode;
        },
        async test(scope) {
            const { project, file } = await capturePropertyProject(scope.cleanup, true, scope.parameters);
            const invocation = `await parent.forall({key: 'retained', generator: gen.constant(0),
                    test(value, sample) { sample.assert.equal(value, 0); return sample.assert.collect(); }});`;
            const cases = [
                {
                    kind: 'missing',
                    body: invocation.replace("'retained'", "'missing'"),
                    reason: 'invocation target was not reached'
                },
                {
                    kind: 'duplicate',
                    body: invocation + invocation,
                    reason: 'encountered a duplicate invocation target'
                },
                {
                    kind: 'unreached',
                    body: 'parent.assert.true(true);',
                    reason: 'invocation target was not reached'
                }
            ];
            for (const { kind, body, reason } of cases) {
                await writeReplayCase(project, nestedReplayCase(body));
                const result = await orchestrator.replayWitness({
                    diagnosticVolume: 'bounded',
                    debug: { mode: 'off', selectors: [] },
                    cwd: project.cwd,
                    config: project.command.config,
                    signal: null,
                    path: file,
                    profile: 'cases'
                });
                const rejectedTarget = result.runnerErrors.some(function replayError(error) {
                    return error.subtype === 'witness-replay' && error.message.includes(reason);
                });
                scope.assert.true(rejectedTarget, { message: `${kind}: ${JSON.stringify(result.runnerErrors)}` });
                scope.assert.equal(result.summary.passed, 0, { message: kind });
            }
            return scope.assert.collect();
        }
    }),
    test('recorded witness replays retain the concrete input', async function (scope: TestScope) {
        const { project, file } = await retainedPropertyProject(scope.cleanup, false, 'in-process');
        await orchestrator.replayWitness({
            diagnosticVolume: 'bounded',
            debug: { mode: 'off', selectors: [] },
            cwd: project.cwd,
            config: project.command.config,
            signal: null,
            path: file,
            profile: 'cases'
        });
        const records = await replayRecords(project);
        const recorded = records.find(function witness(record) {
            return record.replayWitness !== null;
        });
        scope.require.defined(recorded);
        const result = await orchestrator.replay({
            diagnosticVolume: null,
            debug: { mode: 'off', selectors: [] },
            cwd: project.cwd,
            config: project.command.config,
            signal: null,
            runId: recorded.id
        });
        scope.assert.equal(result.summary.failed, 1);
        scope.assert.false(JSON.stringify(result).includes('generated during replay'));

        return scope.assert.collect();
    }),
    table({
        title: 'replays property input without generating',
        cases: ([ 'in-process', 'supervised-process' ] as const).flatMap(function boundary(mode) {
            return [ false, true ].map(function target(nested) {
                return { mode, nested };
            });
        }),
        caseTitle({ mode, nested }) {
            return [ mode, nested ? 'nested' : 'direct' ].map(String).join(', ');
        },
        async test(scope) {
            const { mode, nested } = scope.parameters;
            const { project, file } = await retainedPropertyProject(scope.cleanup, nested, mode);
            const verifyPropertyWitnessResult = await orchestrator.replayWitness({
                diagnosticVolume: 'bounded',
                debug: { mode: 'off', selectors: [] },
                cwd: project.cwd,
                config: project.command.config,
                signal: null,
                path: file,
                profile: 'cases'
            });
            scope.assert.equal(verifyPropertyWitnessResult.summary.failed, 1);
            scope.assert.deepEqual(verifyPropertyWitnessResult.runnerErrors, []);
            scope.assert.false(JSON.stringify(verifyPropertyWitnessResult).includes('generated during replay'));
            const verifyPropertyWitnessCli = await replayWitnessThroughCli(project, file);
            scope.assert.equal(verifyPropertyWitnessCli.code, 1, { message: verifyPropertyWitnessCli.output });

            return scope.assert.collect();
        }
    })
]);
