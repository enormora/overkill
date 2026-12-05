import type { ImplementationCarrier } from '../implementation-participant.ts';
import type { ResolvableSourceLocation, SourceLocation } from '../assertion-protocol/assertion-node-shape.ts';
import { captureSourceLocation, resolveSourceLocation } from '../assertion-protocol/source-location.ts';
import { isBodyReferenceDescriptor, type BodyReference } from './body-reference.ts';

import {
    isPropertyBodyDefinition,
    type PropertyBodyDefinition,
    type PropertyPolicyResolution
} from './property-node.ts';
import type { TestFamilyId } from './identity.ts';
import type { WorkloadInput } from './workload-input.ts';

type ReferencedBody<Value> = unknown extends Value ? BodyReference<never, unknown>
    : Extract<Value, BodyReference<never, unknown>>;
export function isBodyReference<Value>(value: Value): value is ReferencedBody<Value> & Value {
    return isBodyReferenceDescriptor(value) && typeof value.bind === 'function';
}

export type BodyImplementation<Scope, Result> = BodyReference<Scope, Result> | ((scope: Scope) => Result);

export function executableBody<Scope, Result>(body: BodyImplementation<Scope, Result>): (scope: Scope) => Result {
    if (isBodyReference(body)) {
        throw new TypeError('Referenced body was not admitted before execution.');
    }
    return body;
}

export function mapBodyReference<Scope, Result, TargetScope, TargetResult>(
    source: BodyReference<Scope, Result>,
    forward: (body: (scope: Scope) => Result) => (scope: TargetScope) => TargetResult
): BodyReference<TargetScope, TargetResult> {
    return {
        ...source,
        bind(namespace, facts, context) {
            return forward(source.bind(namespace, facts, context));
        }
    };
}

type SourceBody = (...arguments_: readonly never[]) => unknown;

type AuthoredBodyOrigin = {
    readonly body: SourceBody;
    readonly location: ResolvableSourceLocation;
};

export type TableBodyOrigin = AuthoredBodyOrigin & {
    readonly tableIndex: number;
    readonly forwarded: TestBodyOrigin | null;
};
export type TestBodyOrigin = AuthoredBodyOrigin | TableBodyOrigin;

export function isTableBodyOrigin(origin: TestBodyOrigin): origin is TableBodyOrigin {
    return Object.hasOwn(origin, 'tableIndex');
}

const bodyOriginBrand = Symbol.for('@overkill-dev/engine/TestBodyOrigin');

type OriginAttachedBody = SourceBody & {
    readonly [bodyOriginBrand]: TestBodyOrigin;
};

function hasBodyOrigin(body: unknown): body is OriginAttachedBody {
    return typeof body === 'function' && Object.hasOwn(body, bodyOriginBrand);
}

export function readTestBodyOrigin(body: unknown): TestBodyOrigin | null {
    return hasBodyOrigin(body) ? body[bodyOriginBrand] : null;
}

export function testBodyLocation(
    origin: TestBodyOrigin | undefined,
    fallback: ResolvableSourceLocation
): SourceLocation {
    const captured = origin === undefined ? { kind: 'unknown' as const } : resolveSourceLocation(origin.location);
    return captured.kind === 'known' ? captured : resolveSourceLocation(fallback);
}

export function captureTestBodyOrigin(body: SourceBody): TestBodyOrigin {
    return readTestBodyOrigin(body) ??
        Object.freeze({ body, location: captureSourceLocation() });
}

export function attachTestBodyOrigin<Body extends SourceBody>(body: Body, origin: TestBodyOrigin): Body {
    const existing = readTestBodyOrigin(body);
    if (existing !== null) {
        if (existing.body !== origin.body || existing.location !== origin.location) {
            throw new TypeError('Cannot replace test body source ownership.');
        }
        return body;
    }
    Object.defineProperty(body, bodyOriginBrand, { value: origin });
    return body;
}

function isSourceBody(source: unknown): source is SourceBody {
    return typeof source === 'function';
}

export function forwardTestBodyOrigin<Body extends SourceBody>(source: unknown, body: Body): Body {
    const isNotSourceBody = !isSourceBody(source);
    if (isNotSourceBody || source === body) {
        return body;
    }
    const existing = readTestBodyOrigin(body);
    const origin = readTestBodyOrigin(source) ?? Object.freeze({
        body: source,
        location: captureSourceLocation()
    });
    if (existing !== null && existing.body === origin.body) {
        return body;
    }
    return attachTestBodyOrigin(body, origin);
}

const testBodyFamilyBrand = Symbol.for('@overkill-dev/engine/TestBodyFamily');

export type TestBodyFamilyAttachment<Definition> = {
    readonly family: TestFamilyId;
    readonly definition: Definition;
};

export function isPropertyBodyAttachment(attachment: TestBodyFamilyAttachment<unknown> | null): boolean {
    return attachment !== null && (
        attachment.family === 'property' ||
        attachment.family === 'integration' && isPropertyBodyDefinition(attachment.definition)
    );
}

type FamilyAttachedBody<Body, Definition> = Body & {
    readonly [testBodyFamilyBrand]: TestBodyFamilyAttachment<Definition>;
};

function hasTestBodyFamily(value: unknown): value is FamilyAttachedBody<unknown, unknown> {
    return (typeof value === 'function' || isBodyReference(value)) && Object.hasOwn(value, testBodyFamilyBrand);
}

export function readTestBodyFamily(value: unknown): TestBodyFamilyAttachment<unknown> | null {
    return hasTestBodyFamily(value) ? value[testBodyFamilyBrand] : null;
}

export function withReferencedBodyFamily<Body extends BodyReference<never, unknown>, Definition>(
    body: Body,
    attachment: TestBodyFamilyAttachment<Definition>
): FamilyAttachedBody<Body, Definition> {
    return { ...body, [testBodyFamilyBrand]: Object.freeze({ ...attachment }) };
}
export function attachTestBodyFamily<Body extends ImplementationCarrier, Definition>(
    body: Body,
    attachment: TestBodyFamilyAttachment<Definition>
): FamilyAttachedBody<Body, Definition> {
    if (typeof body !== 'function' && !isBodyReference(body)) {
        throw new TypeError('Test body family metadata requires a body function.');
    }
    if (hasTestBodyFamily(body)) {
        throw new TypeError('Test body already has family metadata.');
    }
    if (isBodyReference(body)) {
        return withReferencedBodyFamily(body, attachment);
    }
    return Object.assign(body, {
        [testBodyFamilyBrand]: Object.freeze({ ...attachment })
    });
}

export function forwardTestBodyFamily<Body extends (scope: never) => unknown>(
    source: unknown,
    body: Body
): Body {
    const attachment = readTestBodyFamily(source);
    if (attachment === null) {
        return forwardTestBodyOrigin(source, body);
    }
    const existing = readTestBodyFamily(body);
    if (existing === null) {
        attachTestBodyFamily(body, attachment);
    } else if (existing.family !== attachment.family || existing.definition !== attachment.definition) {
        throw new TypeError('Cannot replace test body family metadata.');
    }
    return forwardTestBodyOrigin(source, body);
}

export function resolveTestBodyFamily(body: unknown, family: TestFamilyId | null): TestFamilyId | null {
    const attachment = readTestBodyFamily(body);
    if (attachment === null) {
        return family;
    }
    if (family !== null && family !== attachment.family) {
        throw new TypeError(`Test body family "${attachment.family}" conflicts with test family "${family}".`);
    }
    return attachment.family;
}

const workloadResolverBrand = Symbol.for('@overkill-dev/engine/TestBodyWorkloadResolver');

type WorkloadResolvedBody<Body> = Body & {
    readonly [workloadResolverBrand]: (workload: WorkloadInput | null) => Body;
};

function hasWorkloadResolver<Body>(body: Body): body is WorkloadResolvedBody<Body> {
    return (typeof body === 'function' || isBodyReference(body)) && Object.hasOwn(body, workloadResolverBrand);
}

export function attachTestBodyWorkloadResolver<Body>(
    body: Body,
    resolve: (workload: WorkloadInput | null) => Body
): Body {
    Object.defineProperty(body, workloadResolverBrand, { value: resolve });
    return body;
}

export function resolveTestBodyWorkload<Body>(body: Body, workload: WorkloadInput | null): Body {
    return hasWorkloadResolver(body) ? body[workloadResolverBrand](workload) : body;
}

function forwardBodyDescriptors(source: ImplementationCarrier, body: ImplementationCarrier): void {
    for (const symbol of Object.getOwnPropertySymbols(source)) {
        const descriptor = Object.getOwnPropertyDescriptor(source, symbol);
        if (symbol !== workloadResolverBrand && descriptor !== undefined) {
            Object.defineProperty(body, symbol, descriptor);
        }
    }
}

export function forwardTestBodyResources<Scope, Result>(
    source: (scope: Scope) => Result,
    forward: (body: (scope: Scope) => Result) => (scope: Scope) => Result
): (scope: Scope) => Result;
export function forwardTestBodyResources<Scope, Result>(
    source: BodyReference<Scope, Result>,
    forward: (body: (scope: Scope) => Result) => (scope: Scope) => Result
): BodyReference<Scope, Result>;
export function forwardTestBodyResources<Scope, Result>(
    source: BodyImplementation<Scope, Result>,
    forward: (body: (scope: Scope) => Result) => (scope: Scope) => Result
): BodyImplementation<Scope, Result>;
export function forwardTestBodyResources<Scope, Result>(
    source: BodyImplementation<Scope, Result>,
    forward: (body: (scope: Scope) => Result) => (scope: Scope) => Result
): BodyImplementation<Scope, Result> {
    const body = isBodyReference(source) ? mapBodyReference(source, forward) : forward(source);
    forwardBodyDescriptors(source, body);
    if (hasWorkloadResolver(source)) {
        attachTestBodyWorkloadResolver(body, function resolveForwardedBody(workload) {
            return forwardTestBodyResources(resolveTestBodyWorkload(source, workload), forward);
        });
    }
    return isBodyReference(body) ? body : forwardTestBodyOrigin(source, body);
}

export type PropertyBodyExecution<Body> = {
    readonly kind: 'body';
    readonly bodyMode: 'property';
    readonly body: Body;
    readonly definition: PropertyBodyDefinition;
    readonly policy: PropertyPolicyResolution;
};

type BuilderBodyExecution<Body> = { readonly kind: 'body'; readonly bodyMode: 'builder'; readonly body: Body; };
export type FamilyBodyExecution<Body> = BuilderBodyExecution<Body> | PropertyBodyExecution<Body>;

export function propertyExecutionForDefinition<Body>(
    body: Body,
    definition: PropertyBodyDefinition
): PropertyBodyExecution<Body> {
    return {
        kind: 'body',
        bodyMode: 'property',
        body,
        definition: { kind: definition.kind, settingsDeclarations: definition.settingsDeclarations },
        policy: { kind: 'unresolved' }
    };
}

function propertyExecutionForBody<Body>(body: Body): PropertyBodyExecution<Body> | null {
    const attachment = readTestBodyFamily(body);
    if (
        attachment === null || ![ 'property', 'integration' ].includes(attachment.family) ||
        !isPropertyBodyDefinition(attachment.definition)
    ) {
        return null;
    }
    return propertyExecutionForDefinition(body, attachment.definition);
}

export function resolveFamilyBodyExecution<Body>(
    execution: FamilyBodyExecution<Body>,
    workload: WorkloadInput | null
): FamilyBodyExecution<Body> {
    const body = resolveTestBodyWorkload(execution.body, workload);
    return execution.bodyMode === 'property'
        ? { ...execution, body }
        : propertyExecutionForBody(body) ?? { ...execution, body };
}
