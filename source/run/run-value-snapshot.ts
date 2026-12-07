import type { RunEngineSelection } from './run-request-types.ts';

const frozenRunValues = new WeakSet();

export function isFrozenRunValue(value: unknown): boolean {
    return value !== null && typeof value === 'object' && frozenRunValues.has(value);
}

export function retainFrozenRunValue<Value>(value: Value): Value {
    if (value !== null && typeof value === 'object') {
        frozenRunValues.add(value);
    }
    return value;
}

export function freezeValue<Value>(value: Value): Value {
    if (value !== null && typeof value === 'object' && !frozenRunValues.has(value)) {
        for (const propertyValue of Object.values(value)) {
            freezeValue(propertyValue);
        }

        Object.freeze(value);
    }

    return value;
}

export function copyRunEngineSelection(engine: RunEngineSelection): RunEngineSelection {
    if (engine.kind === 'instance') {
        return {
            engine: engine.engine,
            kind: 'instance'
        };
    }

    if (engine.kind === 'module') {
        return {
            exportKind: engine.exportKind,
            exportName: engine.exportName,
            kind: 'module',
            moduleUrl: engine.moduleUrl
        };
    }

    return { kind: 'default' };
}
