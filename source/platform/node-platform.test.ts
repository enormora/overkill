import { AsyncLocalStorage } from 'node:async_hooks';
import { suite, test, type TestScope } from '@overkill-dev/test';
import { nodePlatform } from './node-platform.ts';

export const testNode = suite('Node platform', [
    test('keeps an ambient value across an await', async function (scope) {
        const ambient = nodePlatform.createAmbientValue<string>(Symbol('test value'), 'caller');
        const observed = await ambient.runWith('current', async function readLater() {
            await Promise.resolve();
            return ambient.read();
        });
        scope.assert.equal(observed, 'current');
        return scope.assert.collect();
    }),
    test('separates ambient values of overlapping operations', async function (scope) {
        const ambient = nodePlatform.createAmbientValue<string>(Symbol('test value'), 'caller');
        async function readLater(): Promise<string | undefined> {
            await nodePlatform.waitForTurn();
            return ambient.read();
        }
        const observed = await Promise.all([
            ambient.runWith('first', readLater),
            ambient.runWith('second', readLater)
        ]);
        scope.assert.deepEqual(observed, [ 'first', 'second' ]);
        return scope.assert.collect();
    }),
    test('shares a registered value between copies of the module', function (scope) {
        const key = Symbol.for('@overkill-dev/platform/node-platform.test/shared');
        const first = nodePlatform.createAmbientValue<string>(key, 'caller');
        const second = nodePlatform.createAmbientValue<string>(key, 'caller');
        scope.assert.equal(first.runWith('shared', second.read), 'shared');
        return scope.assert.collect();
    }),
    test('adopts a storage that another version registered', function (scope) {
        const key = Symbol.for('@overkill-dev/platform/node-platform.test/adopted');
        const storage = new AsyncLocalStorage<string>();
        Reflect.set(globalThis, key, storage);
        const ambient = nodePlatform.createAmbientValue<string>(key, 'caller');
        scope.assert.equal(storage.run('adopted', ambient.read), 'adopted');
        return scope.assert.collect();
    }),
    test('starts call sites at the caller', function (scope: TestScope) {
        const [ caller ] = nodePlatform.captureCallSites(1);
        scope.require.defined(caller);
        scope.assert.match(caller.scriptName, /node-platform\.test\.ts$/u);
        return scope.assert.collect();
    }),
    test('turns a file URL into a path', function (scope) {
        scope.assert.equal(nodePlatform.resolveScriptFile('file:///test/a%20b.ts'), '/test/a b.ts');
        return scope.assert.collect();
    }),
    test('keeps a script name that is not a valid file URL', function (scope) {
        scope.assert.equal(nodePlatform.resolveScriptFile('file:///test%2Fa.ts'), 'file:///test%2Fa.ts');
        return scope.assert.collect();
    }),
    test('reports a settled promise until observation stops', async function (scope) {
        const settled = new WeakSet<Promise<unknown>>();
        const stop = nodePlatform.observeSettlement(function remember(promise) {
            settled.add(promise);
        });
        const observed = Promise.withResolvers<undefined>();
        observed.resolve(undefined);
        stop();
        const ignored = Promise.withResolvers<undefined>();
        ignored.resolve(undefined);
        await ignored.promise;
        scope.assert.deepEqual([ settled.has(observed.promise), settled.has(ignored.promise) ], [ true, false ]);
        return scope.assert.collect();
    })
]);
