import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { defineMacro, suite, test } from '@overkill-dev/test';

import { z } from 'zod/v4';
import type { RunResult } from '../../../engine/run-result.ts';

import { localAttachmentRunFixture, type AttachmentRunFixture } from '../../../test-support/attachment-run-fixture.ts';
import { runResultFactory } from '../../../test-support/run-result-factory.ts';
import { attachmentsForProducer } from '../../../attachments/attachment-context.ts';
import { createRunRecordSession, type RunRecordSession } from '../../../run/run-record.ts';
import { executeWithRuntimeAttachments } from '../../../run/runtime-attachment-boundary.ts';
import { selectTestProfile } from '../../../run/test-profile.ts';

const resultSchema = z.object({ artifacts: z.array(z.unknown()) });
const snapshotSchema = z.object({
    status: z.enum([ 'started', 'completed', 'interrupted' ]),
    result: resultSchema.nullable()
});
type Snapshot = Readonly<z.infer<typeof snapshotSchema>>;

function parentRecord(fixture: AttachmentRunFixture): RunRecordSession {
    const { resolved, dependencies } = fixture;
    return createRunRecordSession(resolved.cwd, {
        config: resolved.config,
        engine: resolved.engine,
        profile: selectTestProfile(resolved.request.profile, resolved.config),
        projectRoot: resolved.facts.environment.projectRoot,
        request: { ...resolved.request, record: true }
    }, {
        detail: 'detailed',
        origin: null,
        async maintainHistory() {
            return [];
        },
        history: dependencies.createHistoryStorage(resolved.facts.environment.runtimeStateDir, resolved.config.history),
        createId() {
            return '01K00000000000000000000000';
        },
        node: dependencies.node,
        store: dependencies.runtimeStateStore,
        wallClock: dependencies.wallClock,
        versions: { engine: null, node: dependencies.node.version, packages: {} }
    });
}

function parentSnapshot(fixture: AttachmentRunFixture): Snapshot {
    const content = Array.from(fixture.writes.values()).at(-1);
    if (content === undefined) {
        throw new Error('Expected content to satisfy defined.');
    }
    return snapshotSchema.parse(JSON.parse(content));
}

async function captureAttachments(
    fixture: AttachmentRunFixture,
    record: RunRecordSession,
    fail: boolean
): Promise<RunResult> {
    const execute = async function execute(): Promise<RunResult> {
        return await executeWithRuntimeAttachments(fixture.resolved, fixture.dependencies, async function capture() {
            await attachmentsForProducer({ kind: 'resource', name: 'service' }).json(
                { name: 'setup', mediaType: 'application/json' },
                { ready: true }
            );
            if (fail) {
                throw new Error('Execution escaped.');
            }
            return runResultFactory.build();
        }, record);
    };
    return await execute();
}

async function finalizeParent(record: RunRecordSession, result: RunResult | null): Promise<void> {
    if (result === null) {
        await record.interrupt(new Error('Execution escaped.'));
    } else {
        await record.complete(result);
    }
}

async function startedParentRecord(fixture: AttachmentRunFixture): Promise<RunRecordSession> {
    const record = parentRecord(fixture);
    await record.start(null);
    return record;
}
const finalizedParent = defineCompositeAssertion({
    name: 'retains the attachment after finalizing the parent record',
    assert(check, fixture: AttachmentRunFixture, fail: boolean) {
        const final = parentSnapshot(fixture);
        return check.group([
            check.equal(final.status, fail ? 'interrupted' : 'completed'),
            check.equal(final.result?.artifacts.length, 1)
        ]);
    }
});
const assertSharedRecord = defineMacro(function (title: string, fail: boolean) {
    return test(title, async function (scope) {
        const fixture = await localAttachmentRunFixture(scope.cleanup);
        const record = await startedParentRecord(fixture);
        let result: RunResult | null = null;
        if (fail) {
            await scope.assert.rejects(async function () {
                await captureAttachments(fixture, record, fail);
            }, { message: 'Execution escaped.' });
        } else {
            result = await captureAttachments(fixture, record, fail);
        }
        scope.assert(defineCompositeAssertion({
            name: 'keeps the invocation record started during attachment capture',
            assert(check) {
                return check.group([
                    check.equal(fixture.writes.size, 1),
                    check.equal(parentSnapshot(fixture).status, 'started')
                ]);
            }
        }));
        await finalizeParent(record, result);
        scope.assert(finalizedParent, fixture, fail);

        return scope.assert.collect();
    });
});

export const testNode = suite('attachment recording shares its invocation record', [
    assertSharedRecord('successful attachments leave completion to the invocation owner', false),
    assertSharedRecord('escaping failures retain attachments until the invocation owner interrupts', true)
]);
