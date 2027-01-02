import type { BrowserContext } from 'playwright-core';
import { millisecondsUntilSoftTimeout } from '../packages/engine/test-backbone.entry-point.ts';

const longestReserveMilliseconds = 1000;
const reservedShare = 0.2;
const shortestTimeoutMilliseconds = 1;

const runtimeTimeouts = new WeakMap<BrowserContext, number>();

export function assertWaitTimeout(timeout: number | undefined, name: string): void {
    if (timeout !== undefined && (!Number.isSafeInteger(timeout) || timeout <= 0)) {
        throw new TypeError(`${name} must be a positive whole number of milliseconds.`);
    }
}

function timeoutWithinTest(remainingMilliseconds: number | null): number | null {
    if (remainingMilliseconds === null) {
        return null;
    }
    const reserve = Math.min(longestReserveMilliseconds, remainingMilliseconds * reservedShare);
    return Math.max(shortestTimeoutMilliseconds, Math.floor(remainingMilliseconds - reserve));
}

export function limitWaits(context: BrowserContext, runtimeTimeout: number | undefined): void {
    if (runtimeTimeout !== undefined) {
        runtimeTimeouts.set(context, runtimeTimeout);
    }
    const timeout = runtimeTimeout ?? timeoutWithinTest(millisecondsUntilSoftTimeout());
    if (timeout !== null) {
        context.setDefaultTimeout(timeout);
    }
}

export function resolveCheckTimeout(context: BrowserContext, checkTimeout: number | undefined): number | null {
    return checkTimeout ?? runtimeTimeouts.get(context) ?? timeoutWithinTest(millisecondsUntilSoftTimeout());
}
