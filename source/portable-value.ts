import {
    type JsonContainer,
    type JsonSnapshotRetention,
    type RetainedJsonSnapshot,
    snapshotPortableJsonValue
} from './attachments/json-snapshot.ts';

export type PortableValue = boolean | number | string | readonly PortableValue[] | {
    readonly [key: string]: PortableValue;
} | null;

const portableValueSnapshots = new WeakSet();
const retainedSnapshots = new WeakMap<JsonContainer, RetainedJsonSnapshot>();

function findRetainedSnapshot(value: JsonContainer): RetainedJsonSnapshot | undefined {
    return retainedSnapshots.get(value);
}

export function validatePortableValue(value: unknown): void {
    if (Object.is(value, -0)) {
        throw new TypeError('Portable inputs require lossless JSON numbers.');
    }
    if (Array.isArray(value) && Object.getPrototypeOf(value) !== Array.prototype) {
        throw new TypeError('Portable inputs require ordinary JSON arrays.');
    }
}

function rememberPortableSnapshot(snapshot: PortableValue): PortableValue {
    if (typeof snapshot === 'object' && snapshot !== null) {
        portableValueSnapshots.add(snapshot);
    }
    return snapshot;
}

function capturePortableValue(value: unknown, includeDepth: JsonSnapshotRetention['includeDepth']): PortableValue {
    try {
        return rememberPortableSnapshot(snapshotPortableJsonValue(value, validatePortableValue, {
            find: findRetainedSnapshot,
            includeDepth
        }));
    } catch (error: unknown) {
        throw new TypeError('Portable inputs require lossless, acyclic JSON.', { cause: error });
    }
}

export function snapshotReusablePortableValue(value: unknown): PortableValue {
    let deepestContainer = 0;
    const snapshot = capturePortableValue(value, function includeContainerDepth(depth) {
        deepestContainer = Math.max(deepestContainer, depth);
    });
    if (snapshot !== null && typeof snapshot === 'object') {
        retainedSnapshots.set(snapshot, { value: snapshot, depth: deepestContainer });
    }
    return snapshot;
}

export function snapshotPortableValue<Value extends PortableValue>(value: Value): Value;
export function snapshotPortableValue(value: unknown): PortableValue;
export function snapshotPortableValue(value: unknown): PortableValue {
    return capturePortableValue(value, function ignoreDepth() {
        return undefined;
    });
}

export function isPortableValueSnapshot(value: unknown): value is PortableValue {
    return typeof value === 'object' && value !== null && portableValueSnapshots.has(value);
}
