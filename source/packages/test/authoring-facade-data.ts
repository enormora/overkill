import type {
    TestAnnotationsInput,
    TestControlsInput,
    TestScope
} from '../engine/test-backbone.entry-point.ts';
import type { ResourceMap, RuntimeGraph } from '../resources/resource-composition.entry-point.ts';
import { readAuthoringRecord } from './authoring-input.ts';
import {
    readAuthoringAnnotations,
    readAuthoringControls,
    type ReadTestFacadeDefinitionResult,
    type ReservedScopeKey,
    type TestFacadeDefinition
} from './authoring-test-data.ts';
import { ensureRuntimeGraph, readResourceMap } from './resource-wrapper-data.ts';

const createTestFacadeArgumentsError =
    'createTestFacade() requires no arguments or ({ annotations?, controls?, runtime?, resources?, mapScope? }).';
const facadeDefinitionFields: ReadonlySet<string> = new Set([
    'annotations',
    'controls',
    'mapScope',
    'resources',
    'runtime'
]);
const reservedFacadeScopeKeyValues: readonly ReservedScopeKey[] = [
    'attachments',
    'assert',
    'cleanup',
    'collect',
    'drainMicrotasks',
    'parameters',
    'plan',
    'require',
    'resources',
    'runtimes',
    'settleAsyncWork',
    'signal',
    'startInFlight',
    'yieldToNextTurn'
];
const reservedFacadeScopeKeys: ReadonlySet<string> = new Set(reservedFacadeScopeKeyValues);

function assertFacadeDefinitionFields(definition: Readonly<Record<string, unknown>>): void {
    for (const field of Object.keys(definition)) {
        if (!facadeDefinitionFields.has(field)) {
            throw new TypeError(createTestFacadeArgumentsError);
        }
    }
}

function readFacadeRuntime(value: unknown): RuntimeGraph {
    return ensureRuntimeGraph(value, 'createTestFacade() runtime must be a runtime descriptor.');
}

function readFacadeResources(value: unknown): ResourceMap {
    return readResourceMap(value, 'createTestFacade() resources must be a non-empty resource descriptor map.');
}

function isFacadeMapScope(value: unknown): value is (scope: TestScope) => Readonly<Record<string, unknown>> {
    return typeof value === 'function';
}

function readFacadeMappedScope(value: unknown): Readonly<Record<string, unknown>> {
    return readAuthoringRecord(value, 'createTestFacade() mapScope must return an object.');
}

function readFacadeMapScope(value: unknown): (scope: TestScope) => Readonly<Record<string, unknown>> {
    if (!isFacadeMapScope(value)) {
        throw new TypeError('createTestFacade() mapScope must be a function.');
    }

    return function mapFacadeScope(scope) {
        const mappedScope = readFacadeMappedScope(value(scope));

        for (const key of Object.keys(mappedScope)) {
            if (reservedFacadeScopeKeys.has(key)) {
                throw new TypeError(`createTestFacade() mapScope must not return reserved scope key "${key}".`);
            }
        }

        return mappedScope;
    };
}

function readFacadeAnnotations(definition: Readonly<Record<string, unknown>>): TestAnnotationsInput {
    return Object.hasOwn(definition, 'annotations')
        ? readAuthoringAnnotations(definition.annotations)
        : {};
}

function readFacadeControls(definition: Readonly<Record<string, unknown>>): TestControlsInput {
    return Object.hasOwn(definition, 'controls')
        ? readAuthoringControls(definition.controls)
        : {};
}

function readOptionalFacadeRuntime(definition: Readonly<Record<string, unknown>>): RuntimeGraph | null {
    return Object.hasOwn(definition, 'runtime')
        ? readFacadeRuntime(definition.runtime)
        : null;
}

function readOptionalFacadeResources(definition: Readonly<Record<string, unknown>>): ResourceMap | null {
    return Object.hasOwn(definition, 'resources')
        ? readFacadeResources(definition.resources)
        : null;
}

function readOptionalFacadeMapScope(
    definition: Readonly<Record<string, unknown>>
): ((scope: TestScope) => Readonly<Record<string, unknown>>) | null {
    return Object.hasOwn(definition, 'mapScope')
        ? readFacadeMapScope(definition.mapScope)
        : null;
}

export function readTestFacadeDefinition(
    definition: TestFacadeDefinition | undefined
): ReadTestFacadeDefinitionResult {
    if (definition === undefined) {
        return {
            annotations: {},
            controls: {},
            mapScope: null,
            resources: null,
            runtime: null
        };
    }

    const facadeDefinition = readAuthoringRecord(definition, createTestFacadeArgumentsError);
    assertFacadeDefinitionFields(facadeDefinition);

    return {
        annotations: readFacadeAnnotations(facadeDefinition),
        controls: readFacadeControls(facadeDefinition),
        mapScope: readOptionalFacadeMapScope(facadeDefinition),
        resources: readOptionalFacadeResources(facadeDefinition),
        runtime: readOptionalFacadeRuntime(facadeDefinition)
    };
}
