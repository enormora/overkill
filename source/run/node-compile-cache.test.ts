import { suite, table, test } from '@overkill-dev/test';
import { preparePrivateCompileCacheDirectoryUsing } from './node-compile-cache.ts';

const directoryName = 'overkill-worker-cache';
const cachePath = '/cache/overkill-worker-cache';

export const testNode = suite('private Node compile cache', [
    table({
        title: 'skips opening a private cache when Node already controls coverage or caching',
        cases: [
            { key: 'NODE_COMPILE_CACHE', value: '/explicit-cache' },
            { key: 'NODE_DISABLE_COMPILE_CACHE', value: '1' },
            { key: 'NODE_V8_COVERAGE', value: '/coverage' }
        ],
        caseTitle({ key }) {
            return key;
        },
        async test(scope) {
            let opened = false;
            const { key, value } = scope.parameters;
            const directory = await preparePrivateCompileCacheDirectoryUsing(
                directoryName,
                { [key]: value },
                async function open() {
                    opened = true;
                    return cachePath;
                }
            );
            scope.assert.null(directory);
            scope.assert.false(opened);
            return scope.assert.collect();
        }
    }),
    test('opens the requested private cache under ordinary startup', async function (scope) {
        const requested: string[] = [];
        const directory = await preparePrivateCompileCacheDirectoryUsing(directoryName, {}, async function open(name) {
            requested.push(name);
            return cachePath;
        });
        scope.assert.equal(directory, cachePath);
        scope.assert.deepEqual(requested, [ directoryName ]);
        return scope.assert.collect();
    }),
    test('allows workers to start when the private cache directory fails to open', async function (scope) {
        const directory = await preparePrivateCompileCacheDirectoryUsing(directoryName, {}, async function open() {
            throw new Error('Cache unavailable.');
        });
        scope.assert.null(directory);
        return scope.assert.collect();
    })
]);
