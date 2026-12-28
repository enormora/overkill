export type AmbientReach = 'attempt' | 'caller';

export type AmbientValue<Value> = {
    readonly read: () => Value | undefined;
    readonly runWith: <Result>(value: Value, operation: () => Result) => Result;
};

export type CallSite = {
    readonly scriptName: string;
    readonly lineNumber: number | null;
    readonly columnNumber: number | null;
};

export type Platform = {
    readonly kind: 'node' | 'page';
    readonly createAmbientValue: <Value>(key: symbol, reach: AmbientReach) => AmbientValue<Value>;
    readonly captureCallSites: (limit: number) => readonly CallSite[];
    readonly resolveScriptFile: (scriptName: string) => string;
    readonly isPromise: (value: unknown) => value is Promise<unknown>;
    readonly isProxy: (value: unknown) => boolean;
    readonly observeSettlement: (settled: (promise: Promise<unknown>) => void) => () => void;
    readonly waitForTurn: () => Promise<void>;
    readonly warn: (code: string, message: string) => void;
};

export type PlatformSlot = {
    readonly installed: () => Platform | null;
    readonly install: (platform: Platform) => void;
    readonly require: () => Platform;
    readonly ambientValue: <Value>(key: symbol, reach: AmbientReach) => AmbientValue<Value>;
};

const platformKey = Symbol.for('@overkill-dev/platform/v1');

function isPlatform(value: unknown): value is Platform {
    return typeof value === 'object' && value !== null && Object.hasOwn(value, 'createAmbientValue');
}

export function createPlatformSlot(realm: Readonly<Record<PropertyKey, unknown>>): PlatformSlot {
    function installed(): Platform | null {
        const platform = realm[platformKey];
        return isPlatform(platform) ? platform : null;
    }

    function requireInstalled(): Platform {
        const platform = installed();
        if (platform === null) {
            throw new TypeError('Import an Overkill entry point before running tests or assertions.');
        }
        return platform;
    }

    return {
        installed,
        install(platform) {
            const existing = installed();
            if (existing === null) {
                Object.defineProperty(realm, platformKey, { value: platform });
            } else if (existing.kind !== platform.kind) {
                throw new TypeError(
                    `Cannot install the ${platform.kind} platform where the ${existing.kind} platform runs.`
                );
            }
        },
        require: requireInstalled,
        ambientValue<Value>(key: symbol, reach: AmbientReach): AmbientValue<Value> {
            let created: AmbientValue<Value> | null = null;
            function connect(platform: Platform): AmbientValue<Value> {
                created = created ?? platform.createAmbientValue<Value>(key, reach);
                return created;
            }
            return {
                read() {
                    const platform = installed();
                    return platform === null ? undefined : connect(platform).read();
                },
                runWith(value, operation) {
                    return connect(requireInstalled()).runWith(value, operation);
                }
            };
        }
    };
}

export const {
    ambientValue,
    install: installPlatform,
    installed: installedPlatform,
    require: requirePlatform
} = createPlatformSlot(globalThis);

export function isProxy(value: unknown): boolean {
    return installedPlatform()?.isProxy(value) === true;
}

export function isPromise(value: unknown): value is Promise<unknown> {
    return installedPlatform()?.isPromise(value) === true;
}
