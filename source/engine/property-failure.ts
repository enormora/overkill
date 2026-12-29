import { serializeDiagnosticProjection } from '../compare/serialized-value.ts';
import { fixedDiagnosticField, type DiagnosticField } from '../compare/diagnostic-projection.ts';
import type { SerializedValue } from '../compare/serialized-value-shape.ts';
import { assertionPasses, propertyAssertionBoundary } from '../assertion-protocol/evaluation.ts';
import { resolveAssertionLocations } from '../assertion-protocol/assertion-validation.ts';
import { sourceLocationFromStack } from '../assertion-protocol/source-location.ts';
import type { AssertionNode } from '../assertion-protocol/assertion-node.ts';
import type { SourceLocation } from '../assertion-protocol/assertion-node-shape.ts';
import { assertionFailure } from '../test-backbone/recorded-assertion-failure.ts';
import type { PropertyTrialResult } from '../test-backbone/property-execution-host.ts';

function locationKey(location: SourceLocation): string | null {
    return location.kind === 'known' && location.line !== null && location.column !== null
        ? JSON.stringify([ location.file.replaceAll('\\', '/'), location.line, location.column ])
        : null;
}

function assertionIdentity(assertion: AssertionNode): string | null {
    const location = locationKey(resolveAssertionLocations(assertion.sourceLocations)[0]);
    return location === null ? null : JSON.stringify([
        assertion.check,
        assertion.check === 'composite' ? assertion.name : null,
        location
    ]);
}

function exceptionConstructorName(value: unknown): string | null {
    return typeof value === 'function' && value.name.length > 0 ? value.name : null;
}

function exceptionType(thrown: unknown): string | null {
    if (!(thrown instanceof Error)) {
        return null;
    }
    const prototype: unknown = Object.getPrototypeOf(thrown);
    if (typeof prototype !== 'object' || prototype === null) {
        return null;
    }
    const typeConstructor: unknown = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
    return exceptionConstructorName(typeConstructor);
}

function bodyIdentity(trial: Extract<PropertyTrialResult, { readonly kind: 'body-error'; }>): string | null {
    const thrown = trial.result.bodyError?.thrown;
    if (!(thrown instanceof Error)) {
        return null;
    }
    const type = exceptionType(thrown);
    const { stack } = thrown;
    const location = typeof stack === 'string' ? locationKey(sourceLocationFromStack(stack)) : null;
    return location === null || type === null ? null : JSON.stringify([ type, location ]);
}

export function propertyFailureIdentity(trial: PropertyTrialResult): string | null {
    if (trial.kind === 'assertion-failed') {
        const assertion = trial.result.returnedAssertions.find(function failed(value) {
            return !assertionPasses(value);
        });
        return assertion === undefined ? null : assertionIdentity(assertion);
    }
    if (trial.kind === 'body-error') {
        return bodyIdentity(trial);
    }
    return null;
}

export function matchPropertyFailure(
    target: PropertyTrialResult,
    candidate: PropertyTrialResult,
    identity: string,
    explicit: boolean
): PropertyTrialResult | null {
    if (target.kind !== candidate.kind) {
        return null;
    }
    if (explicit) {
        return candidate;
    }
    if (candidate.kind === 'assertion-failed') {
        const assertion = candidate.result.returnedAssertions.find(function matching(value) {
            return !assertionPasses(value) && assertionIdentity(value) === identity;
        });
        return assertion === undefined ? null : { ...candidate, assertion: propertyAssertionBoundary(assertion) };
    }
    return propertyFailureIdentity(candidate) === identity ? candidate : null;
}

function diagnosticLeaves(...keys: readonly string[]): DiagnosticField[] {
    return keys.map(function projectLeaf(key) {
        return fixedDiagnosticField(key, []);
    });
}

const locationFields = diagnosticLeaves('kind', 'file', 'line', 'column');
const errorFields = diagnosticLeaves('message', 'name', 'stack', 'thrown');

function checkFields(): readonly DiagnosticField[] {
    return [
        ...diagnosticLeaves('kind', 'summary', 'id', 'source', 'actual', 'expected'),
        fixedDiagnosticField('sourceLocations', locationFields),
        fixedDiagnosticField('error', errorFields),
        { key: 'children', fields: checkFields }
    ];
}

const failureFields = [
    ...diagnosticLeaves('kind', 'code', 'summary', 'expected', 'actual'),
    { key: 'checks', fields: checkFields }
];

const trialFields = [
    ...diagnosticLeaves('kind', 'failureKey', 'identity', 'inconclusiveReason'),
    fixedDiagnosticField('assertions', failureFields),
    fixedDiagnosticField('bodyError', errorFields),
    fixedDiagnosticField('cleanupErrors', errorFields),
    fixedDiagnosticField('contractFailures', failureFields),
    fixedDiagnosticField('runnerErrors', diagnosticLeaves('subtype', 'message', 'cause'))
];

export function propertyTrialEvidence(trial: PropertyTrialResult, failureKey: string | null): SerializedValue {
    if (trial.kind === 'passed') {
        return serializeDiagnosticProjection({ kind: 'passed' }, diagnosticLeaves('kind'));
    }
    return serializeDiagnosticProjection({
        kind: trial.kind,
        failureKey,
        identity: failureKey ?? propertyFailureIdentity(trial),
        assertions: assertionFailure(trial.result.returnedAssertions),
        bodyError: trial.result.bodyError,
        inconclusiveReason: trial.result.inconclusiveReason,
        cleanupErrors: trial.result.cleanupErrors,
        contractFailures: trial.result.contractFailures,
        runnerErrors: trial.result.runnerErrors
    }, trialFields);
}
