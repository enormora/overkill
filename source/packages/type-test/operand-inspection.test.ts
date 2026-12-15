import { suite, table, test } from '@overkill-dev/test';

import { inspectOperands } from './operand-inspection.ts';

type Operand = { readonly id: number; readonly isErrorType: () => boolean; };

function operand(id: number, recoveryType: boolean): Operand {
    return {
        id,
        isErrorType() {
            return recoveryType;
        }
    };
}

export const testNode = suite('type operand inspection', [
    table({
        title: 'applies the inspection budget to distinct types',
        cases: [
            { title: 'standard limit', inspection: 'standard', count: 2048, expected: null },
            {
                title: 'above the standard limit',
                inspection: 'standard',
                count: 2049,
                expected: 'Type relation operands exceed the supported inspection limit of 2048 types.'
            },
            { title: 'identity limit', inspection: 'identity', count: 32_768, expected: null },
            {
                title: 'above the identity limit',
                inspection: 'identity',
                count: 32_769,
                expected: 'Type relation operands exceed the supported inspection limit of 32768 types.'
            }
        ] as const,
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { count, inspection, expected } = scope.parameters;
            const types = Array.from({ length: count }, function distinctType(_entry, index) {
                return operand(index, false);
            });
            const problem = await inspectOperands(
                {
                    signal: scope.signal,
                    async readChildren() {
                        return [];
                    }
                },
                types,
                inspection
            );
            scope.assert.equal(problem, expected);
            return scope.assert.collect();
        }
    }),
    test('inspects a recursive operand only once', async function (scope) {
        const recursiveType = operand(1, false);
        const problem = await inspectOperands(
            {
                signal: scope.signal,
                async readChildren() {
                    return [ recursiveType ];
                }
            },
            [ recursiveType ],
            'standard'
        );
        scope.assert.equal(problem, null);
        return scope.assert.collect();
    }),
    test('rejects a recovery type reached through another operand', async function (scope) {
        const objectType = operand(1, false);
        const unresolvedMember = operand(2, true);
        const problem = await inspectOperands(
            {
                signal: scope.signal,
                async readChildren() {
                    return [ unresolvedMember ];
                }
            },
            [ objectType ],
            'identity'
        );
        scope.assert.equal(problem, 'Recovery types cannot establish a type relation.');
        return scope.assert.collect();
    }),
    test('stops inspecting when cancellation occurs between batches', async function (scope) {
        const controller = new AbortController();
        const root = operand(1, false);
        const nestedType = operand(2, false);
        await scope.assert.rejects(async function inspectCancelledGraph() {
            await inspectOperands(
                {
                    signal: controller.signal,
                    async readChildren() {
                        controller.abort(new Error('Inspection cancelled.'));
                        return [ nestedType ];
                    }
                },
                [ root ],
                'identity'
            );
        }, { message: 'Inspection cancelled.' });
        return scope.assert.collect();
    })
]);
