import type { ExpectLocator } from './page-expectation.ts';

type PlaywrightTestLibrary = { readonly expect: ExpectLocator; };

function isMissingPackage(error: unknown): boolean {
    return error instanceof Error && Reflect.get(error, 'code') === 'ERR_MODULE_NOT_FOUND';
}

export async function loadExpectFrom(importLibrary: () => Promise<PlaywrightTestLibrary>): Promise<ExpectLocator> {
    try {
        const { expect } = await importLibrary();
        return expect;
    } catch (error: unknown) {
        if (isMissingPackage(error)) {
            throw new Error(
                'onPage checks need the "playwright" package. Install it in the same version as "playwright-core".',
                { cause: error }
            );
        }
        throw error;
    }
}

export async function loadInstalledExpect(): Promise<ExpectLocator> {
    return await loadExpectFrom(async function importPlaywrightTest() {
        return await import('playwright/test');
    });
}
