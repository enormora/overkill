import { table, suite, test } from '@overkill-dev/test';

import { executePropertyNode, propertyExecutionDefaults } from '../test-support/property-execution.ts';
import { gen, property } from '../packages/property/property.entry-point.ts';
import {
    linearizability,
    type LinearizabilityDefinition,
    type LinearizabilityModel,
    type LinearizabilityObservation,
    type LinearizabilityTransition
} from '../packages/linearizability/linearizability.entry-point.ts';

type MalformedProgram = { readonly title: string; readonly input: () => unknown; };

const readModel: LinearizabilityModel<number, number, number> = Object.defineProperties(
    {
        initial(): number {
            return 0;
        },
        transition(
            state: number,
            observation: Readonly<LinearizabilityObservation<number, number>>
        ): LinearizabilityTransition<number> {
            const matches = observation.operation === 0 && observation.outcome.kind === 'returned' &&
                observation.outcome.value === state;
            return matches ? { kind: 'enabled', state } : { kind: 'disabled' };
        }
    },
    { initial: { enumerable: false }, transition: { enumerable: false } }
);

function sparseArray(): unknown[] {
    const values: unknown[] = [];
    values.length = 1;
    return values;
}

const malformedPrograms: readonly MalformedProgram[] = [
    {
        title: 'scalar program',
        input() {
            return null;
        }
    },
    {
        title: 'non-array lane',
        input() {
            return [ null ];
        }
    },
    {
        title: 'sparse lanes',
        input: sparseArray
    },
    {
        title: 'sparse operations',
        input() {
            return [ sparseArray() ];
        }
    }
];
const definition: LinearizabilityDefinition<number, number, unknown, null> = {
    create() {
        return null;
    },
    run() {
        return null;
    },
    model: {
        initial() {
            return 0;
        },
        transition(state, observation) {
            return observation.outcome.kind === 'returned' && observation.outcome.value === null
                ? { kind: 'enabled', state }
                : { kind: 'disabled' };
        }
    },
    maxWork: 100
};

export const testNode = suite('linearizability authoring contracts', [
    test('preserves non-enumerable model callbacks', async function (scope) {
        const caseGenerator = gen.tuple(gen.tuple(gen.constant(0)));
        const propertyCase = property({
            title: 'non-enumerable model',
            generator: caseGenerator,
            test: linearizability({
                create() {
                    return null;
                },
                run(operation: number) {
                    return operation;
                },
                model: readModel,
                maxWork: 100
            })
        });
        const result = await executePropertyNode(
            propertyCase,
            propertyExecutionDefaults
        );
        scope.assert.equal(result.summary.passed, 1);
        return scope.assert.collect();
    }),
    test('rejects invalid budgets and callbacks before executing user code', function (scope) {
        const created: number[] = [];
        const declaration = {
            ...definition,
            create() {
                created.push(1);
                return null;
            }
        };
        for (const maxWork of [ 0, -1, 0.5, Number.POSITIVE_INFINITY, Number.NaN, Number.MAX_SAFE_INTEGER + 1 ]) {
            scope.assert.throws(function () {
                linearizability({ ...declaration, maxWork });
            }, { type: TypeError });
        }
        scope.assert.throws(function () {
            Reflect.apply(linearizability, undefined, [ { ...declaration, run: null } ]);
        }, { type: TypeError });
        scope.assert.empty(created);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects invalid contracts before system creation',
        cases: malformedPrograms,
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { title, input } = scope.parameters;

            const created: number[] = [];
            const body = linearizability({
                ...definition,
                create() {
                    created.push(1);
                    return null;
                }
            });
            const result = await executePropertyNode(
                property({
                    title,
                    generator: gen.constant(null).map(input),
                    async test(value, sample) {
                        const pending: unknown = Reflect.apply(body, undefined, [ value, sample ]);
                        await Promise.resolve(pending);
                        throw new Error('Malformed program was accepted.');
                    }
                }),
                propertyExecutionDefaults
            );
            const outcome = result.perTest[0]?.outcome;
            if (outcome?.kind !== 'fail' || outcome.failures[0].kind !== 'body-error') {
                throw new Error('Expected malformed input to produce a body error.');
            }
            scope.assert.equal(outcome.failures[0].error.name, 'TypeError');
            scope.assert.empty(created);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'preserves synchronous output',
        cases: [
            { description: 'null', input: null },
            { description: 'undefined', input: undefined },
            {
                description: 'returned function',
                input: function returnedFunction() {
                    return 1;
                }
            }
        ],
        caseTitle({ description }) {
            return description;
        },
        async test(scope) {
            const expected = scope.parameters.input;

            const caseGenerator2 = gen.tuple(gen.tuple(gen.constant(0)));
            const propertyCase2 = property({
                title: 'synchronous output',
                generator: caseGenerator2,
                test: linearizability({
                    create() {
                        return null;
                    },
                    run(operation: number) {
                        if (operation !== 0) {
                            throw new Error('Unexpected operation.');
                        }
                        return expected;
                    },
                    model: {
                        initial() {
                            return 0;
                        },
                        transition(state, observation) {
                            const matches = observation.outcome.kind === 'returned' &&
                                observation.outcome.value === expected;
                            return matches ? { kind: 'enabled', state } : { kind: 'disabled' };
                        }
                    },
                    maxWork: 100
                })
            });
            const result = await executePropertyNode(
                propertyCase2,
                propertyExecutionDefaults
            );
            scope.assert.equal(result.summary.passed, 1);
            return scope.assert.collect();
        }
    })
]);
