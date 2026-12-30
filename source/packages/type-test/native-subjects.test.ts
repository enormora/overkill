import { suite, table, test } from '@overkill-dev/test';

import { factory, type Expression, type Block, SyntaxKind, NodeFlags, TokenFlags } from 'typescript-compiler/ast';
import {
    sourceCall,
    sourceFixture,
    type SourceFixture,
    sourceMember,
    sourceSymbol,
    sourceTree
} from '../../test-support/native-source-fixture.ts';
import { nativeReference } from './native-reference.ts';

function subjectFixture(): SourceFixture {
    const fixture = sourceFixture();
    const symbol = sourceSymbol('types', []);
    fixture.bindName('types', symbol);
    fixture.addRelationExport(symbol);
    return fixture;
}

function authorSubject(name: string, operands: readonly Expression[]): ReturnType<typeof sourceCall> {
    return sourceCall(sourceMember(factory.createIdentifier('types'), name), operands);
}

function callAssertion(
    probe: readonly Expression[],
    terminal: string,
    argumentsToTerminal: readonly Expression[]
): ReturnType<typeof sourceCall> {
    const subject = authorSubject('ofCall', probe);
    return sourceTree(sourceCall(sourceMember(subject, terminal), argumentsToTerminal));
}

function inlineProbe(body: Block | Expression): Expression {
    return factory.createArrowFunction(
        undefined,
        undefined,
        [],
        undefined,
        factory.createToken(SyntaxKind.EqualsGreaterThanToken),
        body
    );
}

function literal(value: string): Expression {
    return factory.createStringLiteral(value, TokenFlags.None);
}

function nonCallProbe(): Expression {
    return inlineProbe(literal('not a call'));
}

function emptyProbe(): Expression {
    return inlineProbe(factory.createBlock([]));
}

export const testNode = suite('native type assertion subjects', [
    test('resolves a value operand for a key comparison', async function (scope) {
        const fixture = subjectFixture();
        const value = factory.createIdentifier('value');
        const key = factory.createKeywordTypeNode(SyntaxKind.NumberKeyword);
        const subject = authorSubject('of', [ value ]);
        const assertion = sourceTree(factory.createCallExpression(
            sourceMember(subject, 'hasKey'),
            undefined,
            [ key ],
            [],
            NodeFlags.None
        ));
        scope.assert.deepEqual(await nativeReference(fixture.analysis, assertion), {
            kind: 'key',
            relation: 'hasKey',
            negated: false,
            actual: { kind: 'expression', node: value },
            key,
            expression: assertion
        });
        return scope.assert.collect();
    }),
    test('rejects a subject with neither a type nor a value', async function (scope) {
        const fixture = subjectFixture();
        const expected = factory.createKeywordTypeNode(SyntaxKind.NumberKeyword);
        const subject = authorSubject('of', []);
        const assertion = sourceTree(factory.createCallExpression(
            sourceMember(subject, 'equal'),
            undefined,
            [ expected ],
            [],
            NodeFlags.None
        ));
        await scope.assert.rejects(async function () {
            return await nativeReference(fixture.analysis, assertion);
        }, { message: 'types.of requires one type argument or one expression.' });
        return scope.assert.collect();
    }),
    test('keeps the original call when an acceptance probe uses a statement', async function (scope) {
        const fixture = subjectFixture();
        const call = sourceCall(factory.createIdentifier('greet'), [ literal('Ada') ]);
        const statement = factory.createExpressionStatement(call);
        const body = factory.createBlock([ statement ]);
        const probe = inlineProbe(body);
        const assertion = callAssertion([ probe ], 'isAccepted', []);
        scope.assert.deepEqual(await nativeReference(fixture.analysis, assertion), {
            kind: 'call',
            relation: 'acceptsCall',
            negated: false,
            reason: null,
            probe: call
        });
        return scope.assert.collect();
    }),
    test('retains the declared rejection reason for an expression probe', async function (scope) {
        const fixture = subjectFixture();
        const call = sourceCall(factory.createIdentifier('greet'), []);
        const assertion = callAssertion([ inlineProbe(call) ], 'isRejected', [ literal('argument-count') ]);
        scope.assert.deepEqual(await nativeReference(fixture.analysis, assertion), {
            kind: 'call',
            relation: 'rejectsCall',
            negated: false,
            reason: 'argument-count',
            probe: call
        });
        return scope.assert.collect();
    }),
    table({
        title: 'rejects invalid call subjects and terminals',
        cases: [
            {
                title: 'missing callback',
                probe: [],
                terminal: 'isAccepted',
                reasons: [],
                message: 'A call assertion requires an inline function containing one call.'
            },
            {
                title: 'non-call callback',
                probe: [ nonCallProbe() ],
                terminal: 'isAccepted',
                reasons: [],
                message: 'A call assertion requires an inline function containing one call.'
            },
            {
                title: 'callback with no statements',
                probe: [ emptyProbe() ],
                terminal: 'isAccepted',
                reasons: [],
                message: 'A call assertion requires an inline function containing one call.'
            },
            {
                title: 'dynamic rejection reason',
                probe: [ nonCallProbe() ],
                terminal: 'isRejected',
                reasons: [ factory.createIdentifier('reason') ],
                message: 'Use isAccepted() or isRejected() with one literal rejection reason.'
            },
            {
                title: 'unknown rejection reason',
                probe: [ nonCallProbe() ],
                terminal: 'isRejected',
                reasons: [ literal('unknown') ],
                message: 'Unknown call rejection reason.'
            }
        ],
        caseTitle(row) {
            return row.title;
        },
        async test(scope) {
            const { parameters: row } = scope;
            const fixture = subjectFixture();
            const assertion = callAssertion(row.probe, row.terminal, row.reasons);
            await scope.assert.rejects(async function () {
                return await nativeReference(fixture.analysis, assertion);
            }, { message: row.message });
            return scope.assert.collect();
        }
    })
]);
