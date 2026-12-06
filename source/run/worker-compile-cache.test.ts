import { suite, table, test } from '@overkill-dev/test';
import { allowsStartupSharing, createWorkerCompileCacheUsing } from './worker-compile-cache.ts';

const directory = '/cache/workers';
const startup = { bytes: new SharedArrayBuffer(1), sources: new Map(), resolutions: new Map(), sdk: null };

export const testNode = suite('fresh worker compile cache ownership', [
    table({
        title: 'uses captured startup only with compatible inherited options',
        cases: [
            { title: 'defaults', argumentsList: [], nodeOptions: undefined, shares: true },
            {
                title: 'audit flags',
                argumentsList: [],
                nodeOptions: ' --permission-audit --allow-inspector ',
                shares: true
            },
            { title: 'environment preload', argumentsList: [], nodeOptions: '--import=setup', shares: false },
            {
                title: 'command-line preload',
                argumentsList: [ '--require=setup' ],
                nodeOptions: undefined,
                shares: false
            },
            { title: 'diagnostic flag', argumentsList: [ '--trace-warnings' ], nodeOptions: '', shares: true }
        ],
        caseTitle({ title }) {
            return title;
        },
        test(scope) {
            const { argumentsList, nodeOptions, shares } = scope.parameters;
            scope.assert.equal(allowsStartupSharing(argumentsList, nodeOptions), shares);
            return scope.assert.collect();
        }
    }),
    test('seeds collection once and shares the startup data with execution workers', async function (scope) {
        const opens: boolean[] = [];
        const cache = createWorkerCompileCacheUsing('collect', true, async function open(_lifetime, reusable) {
            opens.push(reusable);
            return directory;
        });
        const collection = await cache.claim('collect');
        scope.assert.null(await cache.claim('run'));
        cache.seedCompleted(startup);
        scope.assert.deepEqual<unknown, unknown>(
            [ collection, await cache.claim('run'), await cache.claim('run') ],
            [
                { directory, mode: 'seed', startup: 'capture' },
                { directory, mode: 'seed', startup },
                { directory, mode: 'read-only', startup }
            ]
        );
        scope.assert.deepEqual(opens, [ true ]);
        await cache.dispose();
        return scope.assert.collect();
    }),
    test('retries a failed seed and disposes its directory exactly once', async function (scope) {
        const activity: string[] = [];
        const cache = createWorkerCompileCacheUsing('run', false, async function open(lifetime) {
            lifetime.defer(function release() {
                activity.push('disposed');
            });
            activity.push('opened');
            return directory;
        });
        const first = await cache.claim('run');
        cache.seedFailed();
        const retry = await cache.claim('run');
        cache.seedCompleted(null);
        scope.assert.deepEqual<unknown, unknown>(
            [ first, retry, await cache.claim('run') ],
            [
                { directory, mode: 'seed', startup: null },
                { directory, mode: 'seed', startup: null },
                { directory, mode: 'read-only', startup: null }
            ]
        );
        await cache.dispose();
        scope.assert.deepEqual(activity, [ 'opened', 'disposed' ]);
        return scope.assert.collect();
    }),
    test('runs without a seed if its cache directory cannot be opened', async function (scope) {
        const cache = createWorkerCompileCacheUsing('collect', true, async function unavailable() {
            return null;
        });
        cache.seedCompleted(startup);
        scope.assert.null(await cache.claim('collect'));
        scope.assert.null(await cache.claim('run'));
        await cache.dispose();
        return scope.assert.collect();
    })
]);
