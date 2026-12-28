import { createPageAmbientValue, type PageRealm } from './page-ambient-value.ts';
import { readPageStack } from './page-stack.ts';
import type { AmbientReach, AmbientValue, Platform } from './platform.ts';

export type PagePlatformDependencies = {
    readonly realm: PageRealm;
    readonly readStack: () => string | undefined;
    readonly warn: (text: string) => void;
};

const platformFrameCount = 2;

async function waitForMessage(): Promise<void> {
    const { port1: receiver, port2: sender } = new MessageChannel();
    const received = Promise.withResolvers<undefined>();
    receiver.addEventListener('message', function receive() {
        received.resolve(undefined);
    });
    receiver.start();
    sender.postMessage(null);
    await received.promise;
    receiver.close();
}

function keepScriptUrl(scriptName: string): string {
    return scriptName;
}

function isPromise(value: unknown): value is Promise<unknown> {
    return value instanceof Promise;
}

function isDetectableProxy(): boolean {
    return false;
}

function stopNothing(): void {
    return undefined;
}

export function createPagePlatform(dependencies: PagePlatformDependencies): Platform {
    return Object.freeze({
        kind: 'page',
        createAmbientValue<Value>(key: symbol, reach: AmbientReach): AmbientValue<Value> {
            return createPageAmbientValue(dependencies.realm, key, reach);
        },
        captureCallSites(limit: number) {
            return readPageStack(dependencies.readStack() ?? '').slice(platformFrameCount, platformFrameCount + limit);
        },
        resolveScriptFile: keepScriptUrl,
        isPromise,
        isProxy: isDetectableProxy,
        observeSettlement() {
            return stopNothing;
        },
        waitForTurn: waitForMessage,
        warn(code: string, message: string) {
            dependencies.warn(`[${code}] ${message}`);
        }
    });
}
