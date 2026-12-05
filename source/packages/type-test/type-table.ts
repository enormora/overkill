import {
    attachTestBodyOrigin,
    captureSourceLocation,
    createTable,
    type NonEmptyReadonlyArray,
    type Table,
    type TestBodyOrigin
} from '../engine/engine.entry-point.ts';
import { readAuthoringString } from '../test/authoring-input.ts';
import {
    activeMacroSourceLocations,
    definitionLocationsForAuthoringCall,
    runWithForwardedSourceLocations
} from '../test/authoring-source-locations.ts';
import {
    createAuthoringAnnotations,
    createAuthoringControls,
    readAuthoringAnnotations,
    readAuthoringControls
} from '../test/authoring-test-data.ts';
import type { TableDefinition } from '../test/table-authoring.ts';
import { isComparisonReference, type ComparisonReference } from './assertion-reference.ts';

type TypeTableCase = {
    readonly title: string;
    readonly assertions: NonEmptyReadonlyArray<ComparisonReference<unknown, unknown>>;
};

type TypeTableDefinition = Pick<TableDefinition<string>, 'annotations' | 'controls' | 'title'> & {
    readonly cases: readonly [TypeTableCase, TypeTableCase, ...readonly TypeTableCase[]];
};

const tableBodies = new WeakSet<TestBodyOrigin['body']>();
const tableArgumentsError = 'table() requires ({ title, cases, annotations?, controls?, caseTitle?, test }).';

export function ownsTypeTableBody(body: TestBodyOrigin['body']): boolean {
    return tableBodies.has(body);
}

function assertTypeTableCases(cases: TypeTableDefinition['cases']): void {
    for (const row of cases) {
        if (
            !Array.isArray(row.assertions) || row.assertions.length === 0 ||
            !row.assertions.every(isComparisonReference)
        ) {
            throw new TypeError('Each type-table case requires at least one type comparison.');
        }
    }
}

export function typeTable(definition: TypeTableDefinition): Table {
    const location = captureSourceLocation();
    assertTypeTableCases(definition.cases);
    function requiresTypeTestFamily(): never {
        throw new Error('This table requires the type-test family. Run it with a type-test profile.');
    }
    tableBodies.add(requiresTypeTestFamily);
    const origin = { body: requiresTypeTestFamily, location };
    const sourceLocations = activeMacroSourceLocations();
    return createTable({
        annotations: createAuthoringAnnotations({}, readAuthoringAnnotations(definition.annotations ?? {})),
        controls: createAuthoringControls({}, readAuthoringControls(definition.controls ?? {})),
        definitionLocations: definitionLocationsForAuthoringCall(),
        cases: definition.cases.map(function typeTableCase(row) {
            return {
                annotations: {},
                body: attachTestBodyOrigin(async function runTypeTableCase() {
                    return runWithForwardedSourceLocations(sourceLocations, requiresTypeTestFamily);
                }, origin),
                controls: {},
                parameters: row.title,
                title: row.title
            };
        }),
        title: readAuthoringString(definition.title, tableArgumentsError)
    });
}
