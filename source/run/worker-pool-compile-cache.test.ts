import { suite, table, test } from '@overkill-dev/test';
import type { TinypoolInstance } from './tinypool-node-compatibility.ts';
import type { WorkerCompileCache, WorkerCompileCacheAccess } from './worker-compile-cache.ts';
import { withWorkerPoolCompileCache } from './worker-pool-creation.ts';

type CacheFixture = {
    readonly pool: TinypoolInstance;
    readonly observed: readonly unknown[];
};

function createPoolFixture(
    access: WorkerCompileCacheAccess | null,
    output: unknown,
    ownsCache: boolean
): CacheFixture {
    const observed: unknown[] = [];
    const pool: TinypoolInstance = {
        threads: [],
        options: { isolateWorkers: true, maxThreads: 2 },
        async run(task, options) {
            observed.push({ task, name: options.name });
            return output;
        },
        async destroy() {
            observed.push('destroy');
        }
    };
    const cache: WorkerCompileCache = {
        seedTask: 'collect',
        async claim(task) {
            observed.push(task);
            return access;
        },
        seedCompleted(startup) {
            observed.push({ captured: startup });
        },
        seedFailed() {
            observed.push('seed failed');
        },
        async dispose() {
            observed.push('dispose');
        }
    };
    return { pool: withWorkerPoolCompileCache(pool, cache, ownsCache ? cache : null), observed };
}

const collect = { kind: 'collect' };
const seed: WorkerCompileCacheAccess = { directory: '/cache', mode: 'seed', startup: 'capture' };

function taskOptions(signal: AbortSignal): Parameters<TinypoolInstance['run']>[1] {
    return { signal, name: 'runTask', transferList: [] };
}

export const testNode = suite('worker pool compile cache', [
    test('unwraps the seed result and transfers the captured startup to the cache', async function (scope) {
        const startup = {
            bytes: new SharedArrayBuffer(1),
            sources: new Map(),
            resolutions: new Map(),
            sdk: null
        };
        const { observed, pool } = createPoolFixture(seed, { result: 'collected', startup }, true);
        scope.assert.equal(await pool.run(collect, taskOptions(scope.signal)), 'collected');
        await pool.destroy();
        scope.assert.deepEqual<unknown, unknown>(observed, [
            'collect',
            { task: { task: collect, cache: seed }, name: 'runWithCompileCache' },
            { captured: startup },
            'destroy',
            'dispose'
        ]);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects invalid seed replies and reports the failed seed to the cache',
        cases: [
            { title: 'missing result', reply: {}, error: 'Expected a worker cache seed result.' },
            {
                title: 'invalid startup',
                reply: { result: 'collected', startup: { bytes: [] } },
                error: 'Expected worker startup modules.'
            }
        ],
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { pool, observed } = createPoolFixture(seed, scope.parameters.reply, false);
            await scope.assert.rejects(async function runSeed() {
                return await pool.run(collect, taskOptions(scope.signal));
            }, { message: scope.parameters.error });
            scope.assert.equal(observed.at(-1), 'seed failed');
            return scope.assert.collect();
        }
    }),
    test('passes non-execution tasks through even while a seed is available', async function (scope) {
        const { observed, pool } = createPoolFixture(seed, 'result', false);
        scope.assert.equal(await pool.run('dispose', taskOptions(scope.signal)), 'result');
        await pool.destroy();
        scope.assert.deepEqual<unknown, unknown>(observed, [ { task: 'dispose', name: 'runTask' }, 'destroy' ]);
        return scope.assert.collect();
    })
]);
