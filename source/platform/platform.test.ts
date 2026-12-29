import { suite, test } from '@overkill-dev/test';
import { nodePlatform } from './node-platform.ts';
import { createPlatformSlot, type Platform } from './platform.ts';

const pagePlatform: Platform = { ...nodePlatform, kind: 'page' };

function runNothing(): undefined {
    return undefined;
}

export const testNode = suite('Platform slot', [
    test('shares the installed platform with other slots of the realm', function (scope) {
        const realm = {};
        createPlatformSlot(realm).install(nodePlatform);
        scope.assert.equal(createPlatformSlot(realm).installed(), nodePlatform);
        return scope.assert.collect();
    }),
    test('keeps the first platform when the same kind is installed again', function (scope) {
        const slot = createPlatformSlot({});
        slot.install(nodePlatform);
        slot.install({ ...nodePlatform });
        scope.assert.equal(slot.installed(), nodePlatform);
        return scope.assert.collect();
    }),
    test('rejects a second kind of platform', function (scope) {
        const slot = createPlatformSlot({});
        slot.install(nodePlatform);
        scope.assert.throws(function installPage() {
            slot.install(pagePlatform);
        }, { message: 'Cannot install the page platform where the node platform runs.' });
        return scope.assert.collect();
    }),
    test('reads no ambient value without a platform', function (scope) {
        const ambient = createPlatformSlot({}).ambientValue<string>(Symbol('test value'), 'caller');
        scope.assert.undefined(ambient.read());
        return scope.assert.collect();
    }),
    test('refuses to provide an ambient value without a platform', function (scope) {
        const ambient = createPlatformSlot({}).ambientValue<string>(Symbol('test value'), 'caller');
        scope.assert.throws(function provideValue() {
            ambient.runWith('value', runNothing);
        }, { message: 'Import an Overkill entry point before running tests or assertions.' });
        return scope.assert.collect();
    }),
    test('connects an ambient value created before the platform was installed', function (scope) {
        const slot = createPlatformSlot({});
        const ambient = slot.ambientValue<string>(Symbol('test value'), 'caller');
        slot.install(nodePlatform);
        scope.assert.equal(ambient.runWith('value', ambient.read), 'value');
        return scope.assert.collect();
    })
]);
