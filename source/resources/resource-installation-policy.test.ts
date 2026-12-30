import { table, suite, test } from '@overkill-dev/test';

import { installNodePlatform } from '../platform/install-node-platform.ts';
import { defineResource, type AnyResourceDefinition } from './resources.ts';
import { createSupervisedResourceCheckSession, type ResourceCheckSession } from './resource-checks.ts';
import {
    withResourceChecks,
    type ResourceCheckInstaller,
    type ResourceCheckInstallationContext
} from './resource-check-registration.ts';

installNodePlatform();

function installationSession(install: ResourceCheckInstaller<AnyResourceDefinition>): ResourceCheckSession {
    const owner = defineResource({
        name: 'owner',
        scope: 'per-case',
        requirements: [],
        acquire() {
            return 42;
        },
        dispose: null
    });
    return createSupervisedResourceCheckSession(withResourceChecks(owner, install), 42, {
        kind: 'standalone',
        stop() {
            return undefined;
        }
    }, {
        now() {
            return 0;
        },
        async run(operation, signal) {
            return await operation(signal);
        }
    });
}
function finish(): void {
    return undefined;
}
export const testNode = suite('resource observation installation admission', [
    test('rejects observation errors recorded during installation', async function (scope) {
        const session = installationSession(function (context) {
            context.ledger.error({ kind: 'lifetime' }, null, new Error('installation evidence failed'));
            return {
                prepare: finish,
                finalize() {
                    return { kind: 'complete' };
                }
            };
        });
        await scope.assert.rejects(async function () {
            await session.install(scope.signal);
        }, { message: 'Resource observation reported installation errors.' });
        scope.assert.throws(session.assertAdmitted, { message: 'Resource observation is stopped.' });
        return scope.assert.collect();
    }),
    table({
        title: 'rejects malformed observer callbacks',
        cases: [ 'prepare', 'finalize' ],
        caseTitle(method) {
            return method;
        },
        async test(scope) {
            const method = scope.parameters;

            const session = installationSession(function () {
                const observation = {
                    prepare: finish,
                    finalize() {
                        return { kind: 'complete' as const };
                    }
                };
                Reflect.set(observation, method, 42);
                return observation;
            });
            await scope.assert.rejects(async function () {
                await session.install(scope.signal);
            }, { message: 'Resource observers require preparation and finalization callbacks.' });
            scope.assert.throws(session.assertAdmitted, { message: 'Resource observation is stopped.' });
            return scope.assert.collect();
        }
    }),
    test('retains cleanup failures registered after closure', async function (scope) {
        const installed = Promise.withResolvers<ResourceCheckInstallationContext<AnyResourceDefinition>>();
        const session = installationSession(function (context) {
            installed.resolve(context);
            return {
                prepare: finish,
                finalize() {
                    return { kind: 'complete' };
                }
            };
        });
        await session.install(scope.signal);
        const context = await installed.promise;
        await session.close(finish);
        const failure = new Error('late cleanup failed');
        context.cleanup.defer(function () {
            throw failure;
        });
        await session.close(finish);
        scope.assert.equal(session.snapshots()[0]?.errors[0]?.cause, failure);
        return scope.assert.collect();
    })
]);
