import type { BrowserContext, Locator } from 'playwright-core';
import type { ExpectLocator, ExpectOptions } from '../browser/page-expectation.ts';

type ExpectCall = { readonly matcher: string; readonly parameters: readonly unknown[]; readonly timeout: unknown; };

export type ExpectRecording = {
    readonly calls: readonly ExpectCall[];
    readonly locators: readonly Locator[];
    readonly signals: readonly AbortSignal[];
    readonly expectLocator: ExpectLocator;
};

export function createContextDouble(): BrowserContext {
    return {
        setDefaultTimeout() {
            return undefined;
        }
    } as unknown as BrowserContext;
}

export function createLocatorDouble(description: string, context: BrowserContext): Locator {
    return {
        page() {
            return {
                context() {
                    return context;
                }
            };
        },
        toString() {
            return description;
        }
    } as unknown as Locator;
}

export function createExpectRecording(settle: () => Promise<void>): ExpectRecording {
    const calls: ExpectCall[] = [];
    const locators: Locator[] = [];
    const signals: AbortSignal[] = [];

    async function record(matcher: string, parameters: readonly unknown[], options: ExpectOptions): Promise<void> {
        calls.push({ matcher, parameters, timeout: options.timeout ?? null });
        signals.push(options.signal);
        await settle();
    }

    return {
        calls,
        locators,
        signals,
        expectLocator(locator) {
            locators.push(locator);
            return {
                async toBeAttached(options) {
                    await record('toBeAttached', [ options.attached ], options);
                },
                async toBeHidden(options) {
                    await record('toBeHidden', [], options);
                },
                async toBeVisible(options) {
                    await record('toBeVisible', [], options);
                },
                async toHaveAttribute(name, value, options) {
                    await record('toHaveAttribute', [ name, value ], options);
                },
                async toHaveText(text, options) {
                    await record('toHaveText', [ text ], options);
                },
                async toHaveValue(value, options) {
                    await record('toHaveValue', [ value ], options);
                }
            };
        }
    };
}
