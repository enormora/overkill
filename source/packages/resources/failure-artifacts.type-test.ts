import { test } from '../test/test.entry-point.ts';
import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import {
    defineResource,
    withFailureArtifacts,
    type RuntimeAttachments,
    type FailureArtifactAttachments
} from './resources.entry-point.ts';

const owner = defineResource({
    name: 'service',
    scope: 'per-run',
    requirements: [],
    acquire() {
        return { secret: 'owner' };
    },
    dispose: null,
    serializeHandle() {
        return { url: 'http://localhost' };
    },
    deserializeHandle() {
        return { url: 'http://localhost' };
    }
});

export const testNode = test(
    'failure preparation receives the owner handle and attempt-only witnesses',
    function (scope) {
        const decorated = withFailureArtifacts(owner, function (capture) {
            scope.assert(types.equal<typeof capture.handle.secret, string>());
            scope.assert(types.lacksKey<typeof capture.handle, 'url'>());
            if (capture.kind === 'attempt') {
                scope.assert(types.equal<IsEqual<typeof capture.attachments, FailureArtifactAttachments>, true>());
                scope.assert(types.acceptsCall, async function () {
                    return capture.attachments.witness({
                        producedBy: { library: 'simulation', libraryVersion: '1.0.0' },
                        simulation: { name: 'service', payload: { version: 1 } },
                        scenario: 'default',
                        seed: null,
                        runtimeSnapshot: null,
                        faultConfiguration: null
                    });
                });
            } else {
                scope.assert(types.equal<IsEqual<typeof capture.attachments, RuntimeAttachments>, true>());
                scope.assert(types.lacksKey<typeof capture.attachments, 'witness'>());
            }
        });
        scope.assert(types.equal<IsEqual<typeof decorated, typeof owner>, true>());
        return scope.assert.collect();
    }
);
