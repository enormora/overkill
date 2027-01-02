import { AsyncLocalStorage } from 'node:async_hooks';
import type { Clock } from '@enormora/clock';
import { withRunnerInfrastructure } from '../execution-ownership.ts';

export function scheduleSupervisionTimeout(
    wallClock: Clock,
    callback: () => void,
    milliseconds: number
): ReturnType<Clock['setTimeout']> {
    const ownedCallback = AsyncLocalStorage.bind(callback);
    return withRunnerInfrastructure(function scheduleWatchdog() {
        return wallClock.setTimeout(ownedCallback, milliseconds);
    });
}

export function clearSupervisionTimeout(wallClock: Clock, timer: ReturnType<Clock['setTimeout']> | null): void {
    if (timer !== null) {
        wallClock.clearTimeout(timer);
    }
}
