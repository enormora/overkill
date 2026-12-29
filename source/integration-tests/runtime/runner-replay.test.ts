import { readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import {
    type CompositeAssertionReturn,
    type CompositeCheckBuilder,
    defineCompositeAssertion
} from '@overkill-dev/test/assert';
import { table, type TestScope, suite, test } from '@overkill-dev/test';

import type { ReplayRunRecord } from '../../run/replay-record-types.ts';
import type { ReplayRunCommand } from '../../packages/run/run.entry-point.ts';
import { replayWitnessRunner as orchestrator } from '../../test-support/replay-witness-fixture.ts';
import {
    replayProject,
    replayProfile,
    writeReplayCase,
    checkoutReplayPassingCase as replayPassingCase,
    replayRecords,
    executeCheckoutReplayCli,
    type ReplayProject
} from '../../test-support/replay-project-fixture.ts';

function replayInput(project: ReplayProject, runId: string): ReplayRunCommand {
    return {
        diagnosticVolume: null,
        debug: { mode: 'off', selectors: [] },
        cwd: project.cwd,
        config: project.command.config,
        signal: null,
        runId
    };
}
const executeOriginal = defineCompositeAssertion({
    name: 'execute original',
    async assert(check, project: ReplayProject) {
        const result = await executeCheckoutReplayCli(project, [ 'run', '--profile', 'cases', '--record' ]);
        return check.equal(result.code, 0);
    }
});
const retainedReplayChecks = async function (
    check: CompositeCheckBuilder<'assert'>,
    project: ReplayProject,
    file: string,
    retained: string
): Promise<CompositeAssertionReturn<'assert'>> {
    const initialChecks = check.equal(await readFile(file, 'utf8'), retained);
    const records = await replayRecords(project);
    return check.group([ initialChecks, check.equal(records.length, 2) ]);
};

const verifyReplay = defineCompositeAssertion({
    name: 'verify replay',
    async assert(check, project: ReplayProject) {
        const [ original ] = await replayRecords(project);
        if (original === undefined) {
            return check.defined(original);
        }

        const file = path.join(project.cwd, '.overkill', 'runs', `${original.id}.json`);
        const retained = await readFile(file, 'utf8');
        await writeReplayCase(project, replayPassingCase('retained case', false));
        const result = await orchestrator.replay(replayInput(project, original.id));
        return check.group([
            check.equal(result.summary.failed, 1),
            check.deepEqual(result.runnerErrors, []),
            await retainedReplayChecks(check.annotated('retained replay'), project, file, retained)
        ]);
    }
});
async function recordedEmptyProject(
    cleanup: TestScope['cleanup']
): Promise<{ readonly project: ReplayProject; readonly original: ReplayRunRecord; }> {
    const project = await replayProject(cleanup, replayProfile('in-process'));
    await writeReplayCase(project, replayPassingCase('empty case', true));
    await orchestrator.run(project.command);
    await orchestrator.run({ ...project.command, request: { ...project.command.request, lastFailed: true } });
    const records = await replayRecords(project);
    const original = records.find(function empty(record) {
        return record.identities.length === 0;
    });
    if (original === undefined) {
        throw new Error('Expected fixture original.');
    }
    return { project, original };
}

export const testNode = suite('replay public execution boundaries', [
    table({
        title: 'reruns current bodies and preserves the source record',
        cases: [ 'in-process', 'supervised-process', 'worker-pool' ] as const,
        caseTitle(mode) {
            return mode;
        },
        async test(scope) {
            const mode = scope.parameters;

            const project = await replayProject(scope.cleanup, replayProfile(mode));
            await writeReplayCase(project, replayPassingCase('retained case', true));
            await scope.assert(executeOriginal, project);
            await scope.assert(verifyReplay, project);
            return scope.assert.collect();
        }
    }),
    test('empty replay requires no surviving source modules', async function (scope) {
        const { project, original } = await recordedEmptyProject(scope.cleanup);
        await unlink(path.join(project.cwd, 'case.test.ts'));
        const result = await orchestrator.replay(replayInput(project, original.id));
        scope.assert.equal(result.perTest.length, 0);
        scope.assert.equal(result.summary.defined, original.replayPlan.defined);
        scope.assert.deepEqual(result.runnerErrors, []);

        return scope.assert.collect();
    }),
    test('replays records written before the merge intent field existed', async function (scope: TestScope) {
        const project = await replayProject(scope.cleanup, replayProfile('in-process'));
        await writeReplayCase(project, replayPassingCase('retained case', true));
        await scope.assert(executeOriginal, project);
        const [ original ] = await replayRecords(project);
        scope.require.defined(original);
        const { recordForMerge: _recordForMerge, ...request } = original.request;
        const file = path.join(project.cwd, '.overkill', 'runs', `${original.id}.json`);
        await writeFile(file, JSON.stringify({ ...original, request }));
        await scope.assert(verifyReplay, project);
        return scope.assert.collect();
    }),
    test('rejects inconsistent records before importing code', async function (scope: TestScope) {
        const project = await replayProject(scope.cleanup, replayProfile('in-process'));
        await writeReplayCase(project, replayPassingCase('retained case', true));
        await orchestrator.run(project.command);
        const [ original ] = await replayRecords(project);
        scope.require.defined(original);
        await writeFile(
            path.join(project.cwd, '.overkill', 'runs', `${original.id}.json`),
            JSON.stringify({ ...original, seed: '123456' })
        );
        await scope.assert.rejects(async function inconsistentSeed() {
            await orchestrator.replay(replayInput(project, original.id));
        }, { message: 'Run record identity or seed is inconsistent.' });

        return scope.assert.collect();
    })
]);
