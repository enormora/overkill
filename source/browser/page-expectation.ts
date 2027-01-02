import type { Locator } from 'playwright-core';

export type ExpectOptions = { readonly signal: AbortSignal; readonly timeout?: number; };

type LocatorExpectations = {
    readonly toBeAttached: (options: ExpectOptions & { readonly attached: boolean; }) => Promise<void>;
    readonly toBeHidden: (options: ExpectOptions) => Promise<void>;
    readonly toBeVisible: (options: ExpectOptions) => Promise<void>;
    readonly toHaveAttribute: (name: string, value: RegExp | string, options: ExpectOptions) => Promise<void>;
    readonly toHaveText: (text: RegExp | string, options: ExpectOptions) => Promise<void>;
    readonly toHaveValue: (value: RegExp | string, options: ExpectOptions) => Promise<void>;
};

export type ExpectLocator = (locator: Locator) => LocatorExpectations;

export type ExpectedAttribute = { readonly name: string; readonly value: RegExp | string; };

export type PageExpectation = {
    readonly condition: string;
    readonly expected: unknown;
    readonly wait: (expectations: LocatorExpectations, options: ExpectOptions) => Promise<void>;
};

export function expectAttached(): PageExpectation {
    return {
        condition: 'to be attached',
        expected: 'attached',
        async wait(expectations, options) {
            await expectations.toBeAttached({ ...options, attached: true });
        }
    };
}

export function expectDetached(): PageExpectation {
    return {
        condition: 'to be detached',
        expected: 'detached',
        async wait(expectations, options) {
            await expectations.toBeAttached({ ...options, attached: false });
        }
    };
}

export function expectHidden(): PageExpectation {
    return {
        condition: 'to be hidden',
        expected: 'hidden',
        async wait(expectations, options) {
            await expectations.toBeHidden(options);
        }
    };
}

export function expectVisible(): PageExpectation {
    return {
        condition: 'to be visible',
        expected: 'visible',
        async wait(expectations, options) {
            await expectations.toBeVisible(options);
        }
    };
}

export function expectAttribute(attribute: ExpectedAttribute): PageExpectation {
    const { name, value } = attribute;
    return {
        condition: `to have the expected "${name}" attribute`,
        expected: value,
        async wait(expectations, options) {
            await expectations.toHaveAttribute(name, value, options);
        }
    };
}

export function expectText(text: RegExp | string): PageExpectation {
    return {
        condition: 'to have the expected text',
        expected: text,
        async wait(expectations, options) {
            await expectations.toHaveText(text, options);
        }
    };
}

export function expectValue(value: RegExp | string): PageExpectation {
    return {
        condition: 'to have the expected value',
        expected: value,
        async wait(expectations, options) {
            await expectations.toHaveValue(value, options);
        }
    };
}
