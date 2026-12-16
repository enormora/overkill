import { suite, test } from '@overkill-dev/test';
import { lastFailedRunFixture } from '../test-support/last-failed-run-fixture.ts';
import { withExecutionSession } from './execution-session-context.ts';
import { configuredFilesRunCollectionSource } from './run-collection-source.ts';
import { readObservedRunInput } from './run-input-resolution.ts';
import { resolveRunRecordPersistence } from './run-profile-facts.ts';

export const testNode = suite('run storage demand', [
    test('skips store lookup when the execution session suppresses recording', async function (scope) {
        const { invocation, dependencies } = lastFailedRunFixture(false);
        const observed = await withExecutionSession({
            lifecycle: { moduleUrl: 'file:///session.ts', exportName: 'createSession' },
            data: null
        }, async function resolveSessionRun() {
            return await readObservedRunInput(
                invocation,
                {
                    ...dependencies,
                    async resolveStoredConfig() {
                        throw new Error('Unrecorded execution attempted to resolve a project store.');
                    }
                },
                configuredFilesRunCollectionSource,
                {
                    observePolicy: null,
                    shouldPersist(request, profile) {
                        return resolveRunRecordPersistence(request, profile).persist;
                    }
                }
            );
        });
        scope.assert.equal(observed.projectRoot, '/project');
        return scope.assert.collect();
    })
]);
