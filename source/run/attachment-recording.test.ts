import { type TestScope, suite, test } from '@overkill-dev/test';

import { attachmentRecording } from '../test-support/attachment-recording.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { exchangedAttachment } from '../test-support/attachment-exchange.ts';
import { createAttachmentRecord } from './attachment-record.ts';
import { collectedRunPlanFromTestPlan } from './collected-run-plan.ts';
import { historyRecordSchema } from './history-record.ts';

export const testNode = suite('attachment run recording', [
    test('persists attachment records with replay evidence', async function (scope: TestScope) {
        const fixture = await attachmentRecording(null);
        const record = await createAttachmentRecord(fixture.resolved, fixture.dependencies, null);
        await record.checkpoint([ exchangedAttachment ]);
        const content = fixture.writes.get(record.session.path);
        scope.require.defined(content);
        const decoded = historyRecordSchema.parse(JSON.parse(content));
        scope.assert.equal(decoded.detail, 'detailed');
        scope.assert.deepEqual(
            [ decoded.replayPlan !== null, decoded.replayProfile !== null, decoded.facts !== null ],
            [ true, true, true ]
        );
        return scope.assert.collect();
    }),
    test('keeps an on-demand record compact when no attachment was captured', async function (scope: TestScope) {
        const fixture = await attachmentRecording(null);
        const record = await createAttachmentRecord(fixture.resolved, fixture.dependencies, null);
        await record.session.complete(runResultFactory.build());
        const content = fixture.writes.get(record.session.path);
        scope.require.defined(content);
        const persisted = historyRecordSchema.parse(JSON.parse(content));
        scope.assert.equal(persisted.detail, 'compact');
        return scope.assert.collect();
    }),
    test('uses an existing record session without starting another run', async function (scope) {
        const fixture = await attachmentRecording(null);
        const record = await createAttachmentRecord(fixture.resolved, fixture.dependencies, fixture.session);
        fixture.clock.advanceByMilliseconds(1);
        scope.assert.deepEqual(
            [ record.session === fixture.session, fixture.calls, record.captureTime() ],
            [ true, [], 1000 ]
        );
        return scope.assert.collect();
    }),
    test('serializes artifact checkpoints with current capture timings', async function (scope) {
        const fixture = await attachmentRecording(null);
        const record = await createAttachmentRecord(fixture.resolved, fixture.dependencies, fixture.session);
        fixture.clock.advanceByMilliseconds(1);
        await Promise.all([ record.checkpoint([]), record.checkpoint([ exchangedAttachment ]) ]);
        scope.assert.equal(fixture.checkpoints.length, 2);
        scope.assert.deepEqual<unknown, unknown>(fixture.checkpoints[1]?.artifacts, [ exchangedAttachment ]);
        scope.assert.equal(fixture.checkpoints[0]?.timings.summary.totalWallTimeMicroseconds, 1000);
        return scope.assert.collect();
    }),
    test('reports persistence failures from artifact checkpoints', async function (scope) {
        const fixture = await attachmentRecording(new Error('Checkpoint failed.'));
        const record = await createAttachmentRecord(fixture.resolved, fixture.dependencies, fixture.session);
        await scope.assert.rejects(async function () {
            await record.checkpoint([ exchangedAttachment ]);
        }, { message: 'Checkpoint failed.' });
        return scope.assert.collect();
    }),
    test('records already collected supervised plans without local test bodies', async function (scope) {
        const fixture = await attachmentRecording(null);
        const { plan } = fixture.resolved;
        if (plan.kind !== 'local') {
            throw new Error('Expected local plan.');
        }
        const resolved = {
            ...fixture.resolved,
            plan: { kind: 'supervised', collectedPlan: collectedRunPlanFromTestPlan(plan.testPlan) }
        } as const;
        const record = await createAttachmentRecord(resolved, fixture.dependencies, fixture.session);
        await record.checkpoint([]);
        scope.assert.equal(fixture.checkpoints[0]?.summary.planned, plan.testPlan.cases.length);
        return scope.assert.collect();
    }),
    test('creates an on-demand record when attachment retention owns persistence', async function (scope: TestScope) {
        const fixture = await attachmentRecording(null);
        const record = await createAttachmentRecord(fixture.resolved, fixture.dependencies, null);
        await record.checkpoint([ exchangedAttachment ]);
        scope.assert.notEqual(record.session, fixture.session);
        const content = fixture.writes.get(record.session.path);
        scope.require.defined(content);
        scope.assert.partialDeepEqual<unknown, unknown>(JSON.parse(content), {
            result: { artifacts: [ { payload: { kind: 'runtime-attachment' } } ] }
        });
        return scope.assert.collect();
    })
]);
