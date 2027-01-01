import { benchmark } from '../../../packages/bench/bench.entry-point.ts';
import { definePlaywrightRuntime } from '../../../packages/browser/browser.entry-point.ts';
import { withRuntime } from '../../../packages/test/resources.entry-point.ts';

const browser = definePlaywrightRuntime({
    name: 'browser',
    engine: 'chromium',
    dimensions: {},
    launch: {},
    context: {},
    appGuards: 'off'
});
const countingButton = '<button onclick="this.textContent = Number(this.textContent) + 1">0</button>';

export const testNode = benchmark({
    title: 'native click',
    sampling: {
        confidenceLevel: 0.95,
        relativePrecision: 0.05,
        absolutePrecision: {},
        minimumSamples: 2,
        maximumSamples: 2
    },
    lifecycle: { garbageCollection: 'off', warmupSamples: 0, cooldown: { mode: 'off' } },
    workloads: [ {
        name: 'counting-button',
        parameters: {},
        budgets: {
            clicks: { minimum: 1, maximum: 1, statistic: { kind: 'observed-minimum' } },
            durationMicroseconds: { minimum: 1, statistic: { kind: 'observed-minimum' } }
        }
    } ],
    run: withRuntime(
        browser,
        async function measureClick(context) {
            const { page } = context.runtimes.browser;
            await page.setContent(countingButton);
            const button = page.getByRole('button');
            const { metrics } = await context.measure(async function clickButton() {
                await button.click();
            });
            return {
                clicks: Number(await button.textContent()),
                durationMicroseconds: metrics.durationMicroseconds
            };
        }
    )
});
