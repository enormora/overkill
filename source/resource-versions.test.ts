import { suite, test } from '@overkill-dev/test';
import {
    collectComponentVersions,
    mergeResourceVersions,
    recordComponentVersions,
    type ComponentVersion
} from './resource-versions.ts';

const older = { resource: 'service', components: [ { name: 'server', version: '1.0.0' } ] } as const;
const newer = { resource: 'service', components: [ { name: 'server', version: '2.0.0' } ] } as const;

export const testNode = suite('resource versions', [
    test('delivers recorded components to the surrounding collection', async function (scope) {
        const collected: ComponentVersion[] = [];
        await collectComponentVersions(function collect(components) {
            collected.push(...components);
        }, async function acquire() {
            await Promise.resolve();
            recordComponentVersions(older.components);
        });
        scope.assert.deepEqual(collected, older.components);
        return scope.assert.collect();
    }),
    test('returns the acquired value from a collection', async function (scope) {
        const acquired = await collectComponentVersions(function ignore() {
            return undefined;
        }, async function acquire() {
            return 'handle';
        });
        scope.assert.equal(acquired, 'handle');
        return scope.assert.collect();
    }),
    test('ignores components recorded after the collection', async function (scope) {
        const collected: ComponentVersion[] = [];
        await collectComponentVersions(function collect(components) {
            collected.push(...components);
        }, async function acquire() {
            return 'handle';
        });
        recordComponentVersions(older.components);
        scope.assert.deepEqual(collected, []);
        return scope.assert.collect();
    }),
    test('merges equal entries', function (scope) {
        scope.assert.deepEqual(mergeResourceVersions([ older, structuredClone(older) ]), [ older ]);
        return scope.assert.collect();
    }),
    test('keeps differing versions of the same resource', function (scope) {
        scope.assert.deepEqual(mergeResourceVersions([ older, newer ]), [ older, newer ]);
        return scope.assert.collect();
    })
]);
