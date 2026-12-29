import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';

import type { ReplayRunRecord } from '../../run/replay-record-types.ts';
import {
    replayProject,
    replayProfile,
    writeReplayCase,
    replayPassingCase,
    replayRecords,
    replayAuthoringUrl,
    type ReplayProject
} from '../../test-support/replay-project-fixture.ts';
import { type RunnerResult, orchestrator, type ReplayRunCommand } from '../../packages/run/run.entry-point.ts';
import { defineReporter } from '../../packages/engine/engine.entry-point.ts';

type RecordedProject = {
    readonly project: ReplayProject;
    readonly record: ReplayRunRecord;
    readonly original: Awaited<ReturnType<typeof orchestrator.run>>;
};
async function recordedProject(cleanup: TestScope['cleanup'], workers: boolean): Promise<RecordedProject> {
    const project = await replayProject(cleanup, replayProfile(workers ? 'worker-pool' : 'in-process'));
    await writeReplayCase(project, replayPassingCase('retained case', true));
    const original = await orchestrator.run(project.command);
    const [ record ] = await replayRecords(project);
    if (record === undefined) {
        throw new Error('Expected a recorded project.');
    }
    return { project, record, original };
}
function input(saved: RecordedProject): ReplayRunCommand {
    return {
        diagnosticVolume: null,
        debug: { mode: 'off', selectors: [] },
        cwd: saved.project.cwd,
        config: saved.project.command.config,
        signal: null,
        runId: saved.record.id
    };
}
async function replaceRecord(saved: RecordedProject, value: unknown): Promise<void> {
    await writeFile(
        path.join(saved.project.cwd, '.overkill', 'runs', `${saved.record.id}.json`),
        JSON.stringify(value)
    );
}

type CancelledWorkerReplayEvidence = { readonly controller: AbortController; readonly result: RunnerResult; };

const cancelledWorkerReplay = defineCompositeAssertion({
    name: 'cancelled worker replay',
    assert(check, { controller, result }: CancelledWorkerReplayEvidence) {
        return check.group([
            check.true(controller.signal.aborted),
            check.equal(result.status, 'failed'),
            check.includes(JSON.stringify(result.runnerErrors), 'Replay was cancelled')
        ]);
    }
});

export const testNode = suite('replay compatibility and cancellation', [
    test('rejects incompatible records before importing source', async function (scope) {
        const saved = await recordedProject(scope.cleanup, false);
        scope.assert.equal(saved.original.status, 'passed', { message: JSON.stringify(saved.original.runnerErrors) });
        await writeReplayCase(saved.project, "throw new Error('Imported incompatible replay.');");
        const incompatibleInput = 'Replay input is incompatible or incomplete.';
        const invalid = [
            { change: { version: 0 }, message: incompatibleInput },
            { change: { version: 99 }, message: incompatibleInput },
            { change: { kind: 'merged' }, message: incompatibleInput },
            { change: { replayPlan: null }, message: incompatibleInput },
            { change: { replayProfile: {} }, message: incompatibleInput },
            { change: { engine: { kind: 'instance' } }, message: incompatibleInput },
            {
                change: { identities: [ ...saved.record.identities, ...saved.record.identities ] },
                message: 'Run record contains inconsistent or duplicate work identities.'
            }
        ];
        for (const { change, message } of invalid) {
            await replaceRecord(saved, { ...saved.record, ...change });
            await scope.assert.rejects(async function rejectBeforeImport() {
                await orchestrator.replay(input(saved));
            }, { message });
        }

        return scope.assert.collect();
    }),
    test('reports interrupted and cross-major replay diagnostics', async function (scope) {
        const saved = await recordedProject(scope.cleanup, false);
        scope.assert.equal(saved.original.status, 'passed', { message: JSON.stringify(saved.original.runnerErrors) });
        await replaceRecord(saved, {
            ...saved.record,
            status: 'interrupted',
            versions: { ...saved.record.versions, node: '0.0.0' }
        });
        const result = await orchestrator.replay(input(saved));
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.includes(result.maintenanceDiagnostics.join('\n'), 'Node major');
        scope.assert.includes(result.maintenanceDiagnostics.join('\n'), 'interrupted trace');

        return scope.assert.collect();
    }),
    test('cancels an active worker replay', async function (scope) {
        const saved = await recordedProject(scope.cleanup, true);
        scope.assert.equal(saved.original.status, 'passed', { message: JSON.stringify(saved.original.runnerErrors) });
        await writeReplayCase(
            saved.project,
            `import {test} from ${JSON.stringify(replayAuthoringUrl)};
export const testNode=test('retained case',async scope=>{
    await new Promise(resolve=>setTimeout(resolve,30000));
    scope.assert.true(true);return scope.assert.collect();
});`
        );
        const controller = new AbortController();
        const reporter = defineReporter(function cancelActiveReplay() {
            return {
                name: 'cancel-active-replay',
                kind: 'real-time',
                sinks: [],
                dispose: null,
                onFinish: null,
                onEvent(event) {
                    if (event.kind === 'test-start') {
                        controller.abort();
                    }
                }
            };
        });
        const command = input(saved);
        const result = await orchestrator.replay({
            ...command,
            config: { ...command.config, reporters: [ reporter ] },
            signal: controller.signal
        });
        scope.assert(cancelledWorkerReplay, { controller, result });

        return scope.assert.collect();
    })
]);
