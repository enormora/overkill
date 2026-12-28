import { isProxy } from '../platform/platform.ts';
import { projectBinary } from './diagnostic-binary.ts';
import { projectBuiltIn, projectFunction } from './diagnostic-built-in.ts';
import {
    projectArray,
    projectKnownRecord,
    projectMap,
    projectSet,
    type DiagnosticContainer
} from './diagnostic-collection.ts';
import { serializePrimitive } from './diagnostic-primitive.ts';
import {
    createDiagnosticLedger,
    diagnosticNodeBytes,
    omitDiagnosticValue,
    fixedDiagnosticField,
    type DiagnosticField,
    type DiagnosticLedger,
    type DiagnosticSelection,
    type DiagnosticVisitor
} from './diagnostic-projection.ts';
import { currentSerializationBudget } from './serialization-context.ts';
import {
    defaultSerializationBudget,
    type SerializationBudget,
    type SerializedValue
} from './serialized-value-shape.ts';
import { isMap, isSet } from './value-brand.ts';

type ReferenceTable = {
    readonly get: (value: Readonly<Record<string, unknown>>) => number | undefined;
    readonly register: (value: Readonly<Record<string, unknown>>) => number;
};

function createReferences(): ReferenceTable {
    const seen = new WeakMap<Readonly<Record<string, unknown>>, number>();
    let reference = 1;
    return {
        get(value) {
            return seen.get(value);
        },
        register(value) {
            const id = reference;
            seen.set(value, id);
            reference += 1;
            return id;
        }
    };
}

function projectCollection(
    value: Readonly<Record<string, unknown>>,
    container: DiagnosticContainer
): SerializedValue | null {
    if (Array.isArray(value)) {
        return projectArray(value, container);
    }
    if (isMap(value)) {
        return projectMap(value, container);
    }
    return isSet(value) ? projectSet(value, container) : null;
}

function projectRecord(value: Readonly<Record<string, unknown>>, container: DiagnosticContainer): SerializedValue {
    const builtIn = projectCollection(value, container) ??
        projectBinary(value, container.ledger) ?? projectBuiltIn(value, container);
    if (builtIn !== null) {
        return builtIn;
    }
    return container.fields.length === 0
        ? omitDiagnosticValue('arbitrary object properties')
        : projectKnownRecord(value, container);
}

function projectReference(
    value: Readonly<Record<string, unknown>>,
    reference: number,
    container: DiagnosticContainer
): SerializedValue {
    return typeof value === 'function'
        ? projectFunction(value, reference, container.ledger)
        : projectRecord(value, container);
}

function projectObject(
    value: Readonly<Record<string, unknown>>,
    container: DiagnosticContainer,
    references: ReferenceTable
): SerializedValue {
    if (isProxy(value)) {
        return omitDiagnosticValue('proxy');
    }
    const previous = references.get(value);
    if (previous !== undefined) {
        return { kind: 'circular', reference: previous };
    }
    const reference = references.register(value);
    try {
        return projectReference(value, reference, container);
    } catch {
        return omitDiagnosticValue('intrinsic value unavailable');
    }
}

function budgetOmission(ledger: DiagnosticLedger): SerializedValue {
    const exhausted = ledger.exhausted();
    return omitDiagnosticValue(exhausted === null ? 'budget' : `${exhausted.reason} (${exhausted.budget})`);
}

function isReference(value: unknown): value is Readonly<Record<string, unknown>> {
    return value !== null && (typeof value === 'object' || typeof value === 'function');
}

function createVisitor(ledger: DiagnosticLedger, references: ReferenceTable): DiagnosticVisitor {
    return function visit(value: unknown, selection: DiagnosticSelection): SerializedValue {
        if (!ledger.spend({ bytes: diagnosticNodeBytes, steps: 1 })) {
            return budgetOmission(ledger);
        }
        if (selection.depth > ledger.budget.depth) {
            return omitDiagnosticValue(`depth (${ledger.budget.depth})`);
        }
        if (isReference(value)) {
            return projectObject(value, { ...selection, ledger, visit }, references);
        }
        return serializePrimitive(value, ledger) ?? omitDiagnosticValue('unknown value');
    };
}

function serializeProjection(
    value: unknown,
    budget: SerializationBudget,
    fields: readonly DiagnosticField[]
): SerializedValue {
    const visit = createVisitor(createDiagnosticLedger(budget), createReferences());
    return visit(value, { depth: 0, fields });
}

export function serializeValueWithBudget(value: unknown, budget: SerializationBudget): SerializedValue {
    return serializeProjection(value, budget, []);
}

export function serializeValue(value: unknown): SerializedValue {
    return serializeValueWithBudget(value, currentSerializationBudget());
}

export function serializeDiagnosticProjection(value: unknown, fields: readonly DiagnosticField[]): SerializedValue {
    return serializeProjection(value, currentSerializationBudget(), fields);
}

export function serializeDiagnosticFields(value: unknown, keys: readonly string[]): SerializedValue {
    return serializeDiagnosticProjection(
        value,
        keys.map(function projectLeaf(key) {
            return fixedDiagnosticField(key, []);
        })
    );
}

export function serializeValueWithin(value: unknown, remaining: number): SerializedValue {
    const budget = currentSerializationBudget();
    const operandBytes = Math.max(0, Math.min(budget.operandBytes, defaultSerializationBudget.operandBytes, remaining));
    return serializeValueWithBudget(value, { ...budget, operandBytes });
}
