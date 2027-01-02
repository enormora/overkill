import { suite, test } from '@overkill-dev/test';

import {
    createDefaultWorkId,
    describeCaseProblem,
    formatCaseId,
    runtimeIdentityKey,
    workIdentityProjection,
    type CaseId
} from './identity.ts';
import { runtimeIdSchema } from './identity-schema.ts';

const browserRuntime = { dimensions: { engine: 'chromium' }, name: 'browser', scenarios: {}, variantId: null };

export const testNode = suite('Identity', [
    test('formatCaseId() renders direct engine identities for display', function (scope) {
        const caseId: CaseId = {
            file: null,
            title: 'row 1',
            params: null,
            suite: [ 'root', 'rows' ]
        };

        scope.assert.equal(formatCaseId(caseId), 'root > rows > row 1');

        return scope.assert.collect();
    }),
    test('describeCaseProblem() names the file and the test', function (scope) {
        const caseId = { file: 'users.test.ts', suite: [ 'users' ], title: 'loads' };
        scope.assert.equal(describeCaseProblem(caseId, 'Not allowed.'), 'users.test.ts: users > loads: Not allowed.');
        return scope.assert.collect();
    }),
    test('describeCaseProblem() omits the file of a collected test without one', function (scope) {
        const caseId = { file: '', suite: [], title: 'loads' };
        scope.assert.equal(describeCaseProblem(caseId, 'Not allowed.'), 'loads: Not allowed.');
        return scope.assert.collect();
    }),
    test('formatCaseId() renders origin and parameter slots when present', function (scope) {
        const caseId: CaseId = {
            file: 'source/users.test.ts',
            title: 'round-trip',
            params: 'seed=42',
            suite: [ 'users' ]
        };

        scope.assert.equal(formatCaseId(caseId), 'source/users.test.ts: users > round-trip [seed=42]');

        return scope.assert.collect();
    }),
    test('runtimeIdentityKey() canonicalizes and distinguishes scenario bindings', function (scope) {
        const first = runtimeIdentityKey({
            dimensions: { node: '26' },
            name: 'api',
            scenarios: { database: 'empty', api: 'payments-500' },
            variantId: null,
            bodyTarget: null
        });
        const reordered = runtimeIdentityKey({
            dimensions: { node: '26' },
            name: 'api',
            scenarios: { api: 'payments-500', database: 'empty' },
            variantId: null,
            bodyTarget: null
        });
        const changed = runtimeIdentityKey({
            dimensions: { node: '26' },
            name: 'api',
            scenarios: { api: 'default', database: 'empty' },
            variantId: null,
            bodyTarget: null
        });

        scope.assert.equal(first, reordered);
        scope.assert.notEqual(first, changed);

        return scope.assert.collect();
    }),
    test('runtimeIdentityKey() separates bodies that run in a browser document', function (scope) {
        const onHost = runtimeIdentityKey({ ...browserRuntime, bodyTarget: 'host' });
        const inDocument = runtimeIdentityKey({ ...browserRuntime, bodyTarget: 'browser-document' });

        scope.assert.notEqual(inDocument, onHost);

        return scope.assert.collect();
    }),
    test('runtimeIdentityKey() keeps the recorded key of runtimes outside a browser document', function (scope) {
        const keys = ([ null, 'host' ] as const).map(function keyWithTarget(bodyTarget) {
            return runtimeIdentityKey({ ...browserRuntime, bodyTarget });
        });
        const recordedKey = '["browser",null,[["engine","chromium"]],[]]';

        scope.assert.deepEqual(keys, [ recordedKey, recordedKey ]);

        return scope.assert.collect();
    }),
    test('workIdentityProjection() omits body targets that leave the identity unchanged', function (scope) {
        const work = createDefaultWorkId({ file: 'a.test.ts', params: null, suite: [], title: 'case' });
        const runtimes = ([ null, 'host', 'browser-document' ] as const).map(function runtimeWithTarget(bodyTarget) {
            return { ...browserRuntime, bodyTarget };
        });

        scope.assert.deepEqual(workIdentityProjection({ ...work, runtimes }).runtimes, [
            { ...browserRuntime },
            { ...browserRuntime },
            { ...browserRuntime, bodyTarget: 'browser-document' }
        ]);

        return scope.assert.collect();
    }),
    test('runtimeIdSchema reads records from before body targets existed', function (scope) {
        const { bodyTarget, ...recorded } = { ...browserRuntime, bodyTarget: null };

        scope.assert.deepEqual(runtimeIdSchema.parse(recorded), { ...recorded, bodyTarget });

        return scope.assert.collect();
    })
]);
