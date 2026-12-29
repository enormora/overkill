import { isPromise } from '../platform/platform.ts';
import { readDiagnosticError } from './diagnostic-error.ts';
import { projectErrorLinks, type DiagnosticContainer } from './diagnostic-collection.ts';
import {
    omitDiagnosticValue,
    projectDiagnosticText,
    readOwnDiagnosticValue,
    type DiagnosticLedger
} from './diagnostic-projection.ts';
import type { SerializedValue } from './serialized-value-shape.ts';
import { isDate, isRegExp, isWeakMap, isWeakSet } from './value-brand.ts';

const patternSource = Object.getOwnPropertyDescriptor(RegExp.prototype, 'source')?.get;
const patternFlags = [
    [ 'hasIndices', 'd' ],
    [ 'global', 'g' ],
    [ 'ignoreCase', 'i' ],
    [ 'multiline', 'm' ],
    [ 'dotAll', 's' ],
    [ 'unicode', 'u' ],
    [ 'unicodeSets', 'v' ],
    [ 'sticky', 'y' ]
] as const;

const readFlags = patternFlags.map(function captureFlagGetter([ name, flag ]) {
    return { flag, read: Object.getOwnPropertyDescriptor(RegExp.prototype, name)?.get };
});

function projectRegExp(value: RegExp, ledger: DiagnosticLedger): SerializedValue {
    const source: unknown = patternSource?.call(value);
    const preview = projectDiagnosticText(typeof source === 'string' ? source : '', ledger);
    if (preview.truncation !== null) {
        return omitDiagnosticValue(preview.truncation.reason);
    }
    const flags = readFlags
        .map(function activeFlag({ flag, read }) {
            return read?.call(value) === true ? flag : '';
        })
        .join('');
    return { kind: 'regexp', source: preview.text, flags };
}

function opaqueKind(value: unknown): 'promise' | 'weak-map' | 'weak-set' | null {
    if (isPromise(value)) {
        return 'promise';
    }
    if (isWeakMap(value)) {
        return 'weak-map';
    }
    return isWeakSet(value) ? 'weak-set' : null;
}

function projectError(
    value: Readonly<Record<string, unknown>>,
    container: DiagnosticContainer
): SerializedValue | null {
    const error = readDiagnosticError(value);
    if (error === null) {
        return null;
    }
    const { ledger } = container;
    const name = projectDiagnosticText(error.name, ledger);
    const message = projectDiagnosticText(error.message, ledger);
    const entries = projectErrorLinks(value, container);
    return {
        kind: 'error',
        name: name.text,
        message: message.text,
        entries,
        truncation: ledger.exhausted() ?? name.truncation ?? message.truncation
    };
}

export function projectFunction(
    value: Readonly<Record<string, unknown>>,
    reference: number,
    ledger: DiagnosticLedger
): SerializedValue {
    const name = readOwnDiagnosticValue(value, 'name');
    if (typeof name !== 'string' || name === '') {
        return { kind: 'function', id: reference, name: null };
    }
    const preview = projectDiagnosticText(name, ledger);
    return preview.truncation === null
        ? { kind: 'function', id: reference, name: preview.text }
        : omitDiagnosticValue(preview.truncation.reason);
}

function projectDate(value: Readonly<Date>): SerializedValue {
    const time = Date.prototype.getTime.call(value);
    return { kind: 'date', value: Number.isNaN(time) ? null : Date.prototype.toISOString.call(value) };
}

export function projectBuiltIn(
    value: Readonly<Record<string, unknown>>,
    container: DiagnosticContainer
): SerializedValue | null {
    if (isDate(value)) {
        return projectDate(value);
    }
    if (isRegExp(value)) {
        return projectRegExp(value, container.ledger);
    }
    const opaque = opaqueKind(value);
    return opaque === null ? projectError(value, container) : { kind: 'opaque', type: opaque };
}
