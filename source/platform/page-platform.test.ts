import { suite, table, test } from '@overkill-dev/test';
import { createPagePlatform } from './page-platform.ts';
import type { Platform } from './platform.ts';

function platformForStack(stack: string | undefined): Platform {
    return createPagePlatform({
        realm: {},
        readStack() {
            return stack;
        },
        warn() {
            return undefined;
        }
    });
}

function createTestPlatform(): Platform {
    return platformForStack(undefined);
}

const chromiumStack = `Error
    at readStack (https://test.example/install.js:1:1)
    at captureCallSites (https://test.example/platform.js:1:1)
    at body (https://test.example/a%20b.js?v=1:12:7)
    at async Promise.all (index 0)
    at new Fixture (https://test.example/fixture.js:3:4)
    at https://test.example/entry.js:5:6`;
const firefoxStack = `readStack@https://test.example/install.js:1:1
captureCallSites@https://test.example/platform.js:1:1
body@https://test.example/a%20b.js?v=1:12:7
async*Fixture@https://test.example/fixture.js:3:4
@https://test.example/entry.js:5:6
`;
const webkitStack = `readStack@https://test.example/install.js:1:1
captureCallSites@https://test.example/platform.js:1:1
body@https://test.example/a%20b.js?v=1:12:7
forEach@[native code]
Fixture@https://test.example/fixture.js:3:4
module code@https://test.example/entry.js:5:6`;

export const testNode = suite('Page platform', [
    table({
        title: 'reads call sites after the frames of the platform',
        cases: [
            { browser: 'Chromium', stack: chromiumStack },
            { browser: 'Firefox', stack: firefoxStack },
            { browser: 'WebKit', stack: webkitStack }
        ],
        caseTitle({ browser }) {
            return browser;
        },
        test(scope) {
            scope.assert.deepEqual(platformForStack(scope.parameters.stack).captureCallSites(32), [
                { scriptName: 'https://test.example/a%20b.js?v=1', lineNumber: 12, columnNumber: 7 },
                { scriptName: 'https://test.example/fixture.js', lineNumber: 3, columnNumber: 4 },
                { scriptName: 'https://test.example/entry.js', lineNumber: 5, columnNumber: 6 }
            ]);
            return scope.assert.collect();
        }
    }),
    test('limits the number of call sites', function (scope) {
        scope.assert.deepEqual(platformForStack(chromiumStack).captureCallSites(1), [
            { scriptName: 'https://test.example/a%20b.js?v=1', lineNumber: 12, columnNumber: 7 }
        ]);
        return scope.assert.collect();
    }),
    test('reads no call sites from an unavailable stack', function (scope) {
        scope.assert.deepEqual(createTestPlatform().captureCallSites(1), []);
        return scope.assert.collect();
    }),
    test('keeps script URLs', function (scope) {
        scope.assert.equal(
            createTestPlatform().resolveScriptFile('https://test.example/a%20b.js'),
            'https://test.example/a%20b.js'
        );
        return scope.assert.collect();
    }),
    test('keeps an attempt value until its operation settles', async function (scope) {
        const ambient = createTestPlatform().createAmbientValue<string>(Symbol('test value'), 'attempt');
        const observed = await ambient.runWith('current', async function readLater() {
            await Promise.resolve();
            return ambient.read();
        });
        scope.assert.equal(observed, 'current');
        return scope.assert.collect();
    }),
    table({
        title: 'forgets an attempt value once its operation settles',
        cases: [ 'fulfilled', 'rejected' ],
        caseTitle(outcome) {
            return outcome;
        },
        async test(scope) {
            const ambient = createTestPlatform().createAmbientValue<string>(Symbol('test value'), 'attempt');
            await Promise.allSettled([
                ambient.runWith('first test', async function settle() {
                    await Promise.resolve();
                    if (scope.parameters === 'rejected') {
                        throw new Error('test failure');
                    }
                })
            ]);
            scope.assert.undefined(ambient.read());
            return scope.assert.collect();
        }
    }),
    test('forgets an attempt value when its operation throws', function (scope) {
        const ambient = createTestPlatform().createAmbientValue<string>(Symbol('test value'), 'attempt');
        scope.assert.throws(function failOperation() {
            ambient.runWith('current', function fail() {
                throw new Error('test failure');
            });
        }, { message: 'test failure' });
        scope.assert.undefined(ambient.read());
        return scope.assert.collect();
    }),
    test('keeps the inner attempt value when the outer operation settles first', async function (scope) {
        const ambient = createTestPlatform().createAmbientValue<string>(Symbol('test value'), 'attempt');
        const inner = Promise.withResolvers<undefined>();
        const outerRun = ambient.runWith('outer', async function settle() {
            await Promise.resolve();
        });
        const innerRun = ambient.runWith('inner', async function waitForInner() {
            await inner.promise;
        });
        await outerRun;
        scope.assert.equal(ambient.read(), 'inner');
        inner.resolve(undefined);
        await innerRun;
        return scope.assert.collect();
    }),
    test('forgets an attempt value before the caller continues', async function (scope) {
        const ambient = createTestPlatform().createAmbientValue<string>(Symbol('test value'), 'attempt');
        await ambient.runWith('current', async function settle() {
            await Promise.resolve();
        });
        scope.assert.undefined(ambient.read());
        return scope.assert.collect();
    }),
    test('provides a caller value during the synchronous part of its operation', function (scope) {
        const ambient = createTestPlatform().createAmbientValue<string>(Symbol('test value'), 'caller');
        scope.assert.equal(ambient.runWith('current', ambient.read), 'current');
        return scope.assert.collect();
    }),
    test('has no caller value after an await instead of a wrong one', async function (scope) {
        const ambient = createTestPlatform().createAmbientValue<string>(Symbol('test value'), 'caller');
        async function readLater(): Promise<string | undefined> {
            await Promise.resolve();
            return ambient.read();
        }
        const observed = await Promise.all([
            ambient.runWith('first', readLater),
            ambient.runWith('second', readLater)
        ]);
        scope.assert.deepEqual(observed, [ undefined, undefined ]);
        return scope.assert.collect();
    }),
    test('shares a registered value between copies of the module', function (scope) {
        const realm = {};
        const dependencies = {
            realm,
            readStack() {
                return undefined;
            },
            warn() {
                return undefined;
            }
        };
        const key = Symbol.for('test shared value');
        const first = createPagePlatform(dependencies).createAmbientValue<string>(key, 'attempt');
        const second = createPagePlatform(dependencies).createAmbientValue<string>(key, 'attempt');
        scope.assert.equal(first.runWith('shared', second.read), 'shared');
        return scope.assert.collect();
    }),
    test('keeps an unregistered value private to its copy of the module', function (scope) {
        const platform = createTestPlatform();
        const key = Symbol('test private value');
        const first = platform.createAmbientValue<string>(key, 'attempt');
        const second = platform.createAmbientValue<string>(key, 'attempt');
        scope.assert.undefined(first.runWith('private', second.read));
        return scope.assert.collect();
    }),
    test('recognizes a promise', function (scope) {
        scope.assert.equal(createTestPlatform().isPromise(Promise.resolve()), true);
        return scope.assert.collect();
    }),
    test('does not recognize an object that only looks like a promise', function (scope) {
        scope.assert.equal(createTestPlatform().isPromise({ [Symbol.toStringTag]: 'Promise' }), false);
        return scope.assert.collect();
    }),
    test('never reports a proxy because pages cannot detect one', function (scope) {
        scope.assert.equal(createTestPlatform().isProxy(new Proxy({}, {})), false);
        return scope.assert.collect();
    }),
    test('waits until queued microtasks have run', async function (scope) {
        const events: string[] = [];
        async function record(event: string, finished: Promise<void>): Promise<void> {
            await finished;
            events.push(event);
        }
        async function waitForMicrotasks(): Promise<void> {
            await Promise.resolve();
            await Promise.resolve();
        }
        await Promise.all([
            record('turn', createTestPlatform().waitForTurn()),
            record('microtasks', waitForMicrotasks())
        ]);
        scope.assert.deepEqual(events, [ 'microtasks', 'turn' ]);
        return scope.assert.collect();
    }),
    test('passes the code and message of a warning on', function (scope) {
        const warnings: string[] = [];
        createPagePlatform({
            realm: {},
            readStack() {
                return undefined;
            },
            warn(text) {
                warnings.push(text);
            }
        })
            .warn('TEST_CODE', 'test message');
        scope.assert.deepEqual(warnings, [ '[TEST_CODE] test message' ]);
        return scope.assert.collect();
    })
]);
