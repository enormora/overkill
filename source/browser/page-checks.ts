import { stripVTControlCharacters } from 'node:util';
import type { Locator } from 'playwright-core';
import {
    defineCompositeAssertion,
    type CompositeAssertionGroup,
    type CompositeAssertionReference
} from '../packages/assert/assert.entry-point.ts';
import {
    expectAttached,
    expectAttribute,
    expectDetached,
    expectHidden,
    expectText,
    expectValue,
    expectVisible,
    type ExpectedAttribute,
    type ExpectLocator,
    type ExpectOptions,
    type PageExpectation
} from './page-expectation.ts';
import { assertWaitTimeout, resolveCheckTimeout } from './wait-timeout.ts';

export type WaitLimits = { readonly timeout?: number | undefined; };

export type WaitingCheck<Expected extends readonly unknown[]> = (
    limits?: WaitLimits
) => CompositeAssertionReference<
    [locator: Locator, ...expected: Expected],
    Promise<CompositeAssertionGroup<'assert'>>
>;

export type PageChecks = {
    readonly attached: WaitingCheck<readonly []>;
    readonly detached: WaitingCheck<readonly []>;
    readonly hasAttribute: WaitingCheck<readonly [attribute: ExpectedAttribute]>;
    readonly hasText: WaitingCheck<readonly [text: RegExp | string]>;
    readonly hasValue: WaitingCheck<readonly [value: RegExp | string]>;
    readonly hidden: WaitingCheck<readonly []>;
    readonly visible: WaitingCheck<readonly []>;
};

type WaitOutcome = { readonly kind: 'met'; } | {
    readonly kind: 'unmet';
    readonly actual: unknown;
    readonly error: Error;
};

function readActual(error: unknown): unknown {
    const result: unknown = error instanceof Error ? Reflect.get(error, 'matcherResult') : null;
    return typeof result === 'object' && result !== null ? Reflect.get(result, 'actual') : undefined;
}

function readableError(error: unknown): Error {
    return new Error(stripVTControlCharacters(error instanceof Error ? error.message : String(error)));
}

async function observeWait(wait: () => Promise<void>): Promise<WaitOutcome> {
    try {
        await wait();
        return { kind: 'met' };
    } catch (error: unknown) {
        return { kind: 'unmet', actual: readActual(error), error: readableError(error) };
    }
}

function expectOptions(locator: Locator, signal: AbortSignal, limits: WaitLimits | undefined): ExpectOptions {
    const timeout = resolveCheckTimeout(locator.page().context(), limits?.timeout);
    return timeout === null ? { signal } : { signal, timeout };
}

function definePageCheck<Expected extends readonly unknown[]>(
    loadExpect: () => Promise<ExpectLocator>,
    name: keyof PageChecks,
    describeExpectation: (...expected: Expected) => PageExpectation
): WaitingCheck<Expected> {
    return function createLimitedCheck(limits) {
        assertWaitTimeout(limits?.timeout, 'timeout');
        return defineCompositeAssertion({
            name: `onPage.${name}`,
            async assert(check, locator: Locator, ...parameters: Expected) {
                const expectLocator = await loadExpect();
                const { expected, wait } = describeExpectation(...parameters);
                const outcome = await observeWait(async function waitOnPage() {
                    await wait(expectLocator(locator), expectOptions(locator, check.signal, limits));
                });
                const waited = await check.fromRejectable('Playwright', async function reportUnmetCondition() {
                    if (outcome.kind === 'unmet') {
                        throw outcome.error;
                    }
                });
                const actual = outcome.kind === 'met' ? expected : outcome.actual;
                return check.compared({ actual, expected, children: [ waited ] });
            },
            formatSummary(_context, locator: Locator, ...parameters: Expected) {
                return `Expected ${String(locator)} ${describeExpectation(...parameters).condition}.`;
            }
        });
    };
}

export function createPageChecks(loadExpect: () => Promise<ExpectLocator>): PageChecks {
    return Object.freeze({
        attached: definePageCheck(loadExpect, 'attached', expectAttached),
        detached: definePageCheck(loadExpect, 'detached', expectDetached),
        hasAttribute: definePageCheck(loadExpect, 'hasAttribute', expectAttribute),
        hasText: definePageCheck(loadExpect, 'hasText', expectText),
        hasValue: definePageCheck(loadExpect, 'hasValue', expectValue),
        hidden: definePageCheck(loadExpect, 'hidden', expectHidden),
        visible: definePageCheck(loadExpect, 'visible', expectVisible)
    });
}
