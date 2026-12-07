import type { DiffPathSegment } from '../diff/diff-shape.ts';
import type { SerializedPropertyKey } from './serialized-value-shape.ts';

function serializedKey(key: PropertyKey): SerializedPropertyKey {
    return typeof key === 'symbol'
        ? { kind: 'symbol', value: key.toString() }
        : { kind: 'string', value: String(key) };
}

export function propertySegment(key: PropertyKey): DiffPathSegment {
    return {
        key: serializedKey(key),
        kind: 'property'
    };
}

export function indexSegment(index: number): DiffPathSegment {
    return { index, kind: 'index' };
}
