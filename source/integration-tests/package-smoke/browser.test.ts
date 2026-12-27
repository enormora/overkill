import { suite } from '@overkill-dev/test';
import { evaluateInConsumer } from './support/evaluate-in-consumer.ts';
import { packageConsumer } from './support/package-consumer.ts';

const script = `
import { registerHooks } from 'node:module';
const loaded = [];
registerHooks({
    resolve(specifier, context, nextResolve) {
        loaded.push(specifier);
        return nextResolve(specifier, context);
    }
});
const { definePlaywrightRuntime } = await import('@overkill-dev/browser');
const { startRuntime } = await import('@overkill-dev/resources');
const runtime = definePlaywrightRuntime({
    name: 'browser', engine: 'chromium', dimensions: {}, context: {}, appGuards: 'off',
    launch: { executablePath: '/missing-browser' }
});
const loadedByDefinition = loaded.includes('playwright-core');
const [ started ] = await Promise.allSettled([
    startRuntime({ runtime, signal: new AbortController().signal })
]);
console.log(JSON.stringify({
    loadedByDefinition,
    loadedByAcquisition: loaded.includes('playwright-core'),
    status: started.status
}));
`;

const { test } = packageConsumer('packaged browser runtime', function consumerFixture(consumerDirectory) {
    async function execute(source: string): Promise<string> {
        return await evaluateInConsumer(consumerDirectory, source);
    }
    return { execute };
});

export const testNode = suite('packaged browser runtime', [
    test('loads Playwright only when a page is acquired', async function (scope) {
        const { execute } = scope.resources.consumer;

        const result = await execute(script);
        scope.assert.equal(
            result.trim(),
            JSON.stringify({ loadedByDefinition: false, loadedByAcquisition: true, status: 'rejected' })
        );
        return scope.assert.collect();
    })
]);
