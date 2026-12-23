import { devices as deviceCatalog, type BrowserContext, type Page } from 'playwright-core';
import type { Except, IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import {
    defineRuntimeMatrix,
    type RuntimeContext,
    type RuntimeDimensions
} from '../resources/resources.entry-point.ts';
import { definePlaywrightRuntime, type BrowserEngine, type PlaywrightRuntimeInput } from './browser.entry-point.ts';

type BrowserInput = PlaywrightRuntimeInput<'browser', RuntimeDimensions>;
type WithField<Key extends keyof BrowserInput, Value> = Except<BrowserInput, Key> & Readonly<Record<Key, Value>>;

const input = { name: 'browser', launch: {}, context: {}, appGuards: 'off' } as const;
const desktop = definePlaywrightRuntime({ ...input, engine: 'chromium', dimensions: { device: 'desktop' } });
const devices = defineRuntimeMatrix({
    name: 'browser',
    shared: { name: 'browser', launch: {}, appGuards: 'off' } as const,
    variants: {
        desktop,
        mobile(shared) {
            return definePlaywrightRuntime({
                ...shared,
                engine: 'webkit',
                dimensions: { device: 'mobile' },
                context: { ...deviceCatalog['iPhone 15'] }
            });
        }
    }
});

export const testNode = suite('Playwright runtime types', [
    test('exposes the native page and context', function (scope) {
        scope.assert(types.equal<
            IsEqual<RuntimeContext<typeof desktop>, { readonly context: BrowserContext; readonly page: Page; }>,
            true
        >());
        return scope.assert.collect();
    }),
    test('exposes the native page through a device matrix', function (scope) {
        scope.assert(types.equal<IsEqual<RuntimeContext<typeof devices>['page'], Page>, true>());
        return scope.assert.collect();
    }),
    test('adds the engine to the declared dimensions', function (scope) {
        scope.assert(types.equal<typeof desktop.dimensions.engine, BrowserEngine>());
        scope.assert(types.equal<typeof desktop.dimensions.device, 'desktop'>());
        return scope.assert.collect();
    }),
    test('rejects an unknown engine', function (scope) {
        scope.assert(types.equal<IsAssignable<WithField<'engine', 'safari'>, BrowserInput>, false>());
        return scope.assert.collect();
    }),
    test('rejects a caller supplied engine dimension', function (scope) {
        scope.assert(
            types.equal<IsAssignable<WithField<'dimensions', { readonly engine: 'webkit'; }>, BrowserInput>, false>()
        );
        return scope.assert.collect();
    }),
    test('omits launch options owned by the runner', function (scope) {
        scope.assert(types.equal<Extract<keyof BrowserInput['launch'], `handleSIG${string}`>, never>());
        return scope.assert.collect();
    }),
    test('requires an explicit app guard choice', function (scope) {
        scope.assert(types.equal<IsAssignable<Except<BrowserInput, 'appGuards'>, BrowserInput>, false>());
        return scope.assert.collect();
    })
]);
