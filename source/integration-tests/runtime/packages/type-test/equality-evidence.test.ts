import { suite, test } from '@overkill-dev/test';

import { runNativeProject } from '../../../../test-support/native-type-project.ts';

const wideCases = `type Bit = '0' | '1';
type Byte = \`\${Bit}\${Bit}\${Bit}\${Bit}\${Bit}\${Bit}\${Bit}\${Bit}\`;
type Wide = \`\${Byte}\${Bit}\${Bit}\${Bit}\`;
type Larger = \`\${Byte}\${Byte}\`;
type Narrower = Exclude<Wide, '00000000000'>;
// @ts-expect-error intentionally unresolved type behind a valid alias
type Invalid = readonly [Wide, { readonly missing: Missing }];
const nodes = [
    test('wide identity', scope => {
        scope.assert(types.of<Wide>().equal<Wide>());
        return scope.assert.collect();
    }),
    test('negated wide identity', scope => {
        scope.assert(types.of<Wide>().notEqual<Wide>());
        return scope.assert.collect();
    }),
    test('different wide types', scope => {
        scope.assert(types.of<Wide>().equal<Narrower>());
        return scope.assert.collect();
    }),
    test('wide assignability', scope => {
        scope.assert(types.of<Wide>().assignableTo<Wide>());
        return scope.assert.collect();
    }),
    test('wide identity with recovery', scope => {
        scope.assert(types.of<Invalid>().equal<Invalid>());
        return scope.assert.collect();
    }),
    test('wide identity above the limit', scope => {
        scope.assert(types.of<Larger>().equal<Larger>());
        return scope.assert.collect();
    })
];`;

export const testNode = suite('type equality evidence', [
    test(
        'allows wider identity comparisons while retaining recovery checks and inspection limits',
        async function (scope) {
            const result = await runNativeProject(scope.cleanup, wideCases, null);
            const diagnostics = result.errors.flatMap(function reasons(error) {
                return error.split('; ').map(function reason(message) {
                    return message.replace(/^.*cases\.ts:\d+:\d+ /u, '');
                });
            });
            scope.assert.deepEqual(
                { completions: result.completions, diagnostics },
                {
                    completions: [
                        { title: 'wide identity', verdict: 'pass' },
                        { title: 'negated wide identity', verdict: 'fail' },
                        { title: 'different wide types', verdict: 'inconclusive' },
                        { title: 'wide assignability', verdict: 'inconclusive' },
                        { title: 'wide identity with recovery', verdict: 'inconclusive' },
                        { title: 'wide identity above the limit', verdict: 'inconclusive' }
                    ],
                    diagnostics: [
                        'Type relation operands exceed the supported inspection limit of 2048 types.',
                        'Type relation operands exceed the supported inspection limit of 2048 types.',
                        'Recovery types cannot establish a type relation.',
                        'Type relation operands exceed the supported inspection limit of 32768 types.'
                    ]
                }
            );
            return scope.assert.collect();
        }
    )
]);
