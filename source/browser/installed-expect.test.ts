import { suite, test } from '@overkill-dev/test';
import { createExpectRecording } from '../test-support/page-expect-recording.ts';
import { loadExpectFrom } from './installed-expect.ts';

const missingPackageMessage =
    'onPage checks need the "playwright" package. Install it in the same version as "playwright-core".';

async function settleImmediately(): Promise<void> {
    return undefined;
}

export const testNode = suite('Playwright expect loader', [
    test('returns the installed expect', async function (scope) {
        const { expectLocator } = createExpectRecording(settleImmediately);
        const loaded = await loadExpectFrom(async function importLibrary() {
            return { expect: expectLocator };
        });
        scope.assert.equal(loaded, expectLocator);
        return scope.assert.collect();
    }),
    test('names the package to install when it is missing', async function (scope) {
        const missing = Object.assign(new Error('Cannot find package'), { code: 'ERR_MODULE_NOT_FOUND' });
        await scope.assert.rejects(async function () {
            return await loadExpectFrom(async function importLibrary() {
                throw missing;
            });
        }, { message: missingPackageMessage });
        return scope.assert.collect();
    }),
    test('keeps an error raised by the installed package', async function (scope) {
        await scope.assert.rejects(async function () {
            return await loadExpectFrom(async function importLibrary() {
                throw new TypeError('broken installation');
            });
        }, { name: 'TypeError', message: 'broken installation' });
        return scope.assert.collect();
    })
]);
