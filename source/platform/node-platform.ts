import { AsyncLocalStorage } from 'node:async_hooks';
import { setImmediate as waitForImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
// eslint-disable-next-line node/no-unsupported-features/node-builtins -- Node 26 provides bounded call sites without invoking application stack formatters.
import { getCallSites, types } from 'node:util';
import { promiseHooks } from 'node:v8';
import type { AmbientValue, Platform } from './platform.ts';

function isStorage<Value>(value: unknown): value is AsyncLocalStorage<Value> {
    return value instanceof AsyncLocalStorage;
}

function sharedStorage<Value>(key: symbol): AsyncLocalStorage<Value> {
    const existing: unknown = Reflect.get(globalThis, key);
    if (isStorage<Value>(existing)) {
        return existing;
    }
    const created = new AsyncLocalStorage<Value>();
    Object.defineProperty(globalThis, key, { value: created });
    return created;
}

function createAmbientValue<Value>(key: symbol): AmbientValue<Value> {
    const storage = Symbol.keyFor(key) === undefined ? new AsyncLocalStorage<Value>() : sharedStorage<Value>(key);
    return {
        read() {
            return storage.getStore();
        },
        runWith(value, operation) {
            return storage.run(value, operation);
        }
    };
}

function resolveScriptFile(scriptName: string): string {
    if (!scriptName.startsWith('file:')) {
        return scriptName;
    }
    try {
        return fileURLToPath(scriptName);
    } catch {
        return scriptName;
    }
}

export const nodePlatform: Platform = Object.freeze({
    kind: 'node',
    createAmbientValue,
    captureCallSites(limit: number) {
        return getCallSites(limit + 1).slice(1);
    },
    resolveScriptFile,
    isPromise: types.isPromise,
    isProxy: types.isProxy,
    observeSettlement(settled: (promise: Promise<unknown>) => void) {
        const stop = promiseHooks.onSettled(settled);
        return function stopObserving() {
            Reflect.apply(stop, undefined, []);
        };
    },
    async waitForTurn() {
        await waitForImmediate();
    },
    warn(code: string, message: string) {
        process.emitWarning(message, { code });
    }
});
