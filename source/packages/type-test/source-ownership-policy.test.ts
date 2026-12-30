import { table, suite, test } from '@overkill-dev/test';
import {
    type ArrowFunction,
    type ObjectLiteralExpression,
    factory,
    TokenFlags,
    SyntaxKind,
    NodeFlags
} from 'typescript-compiler/ast';
import type { TestPlan } from '../../test-backbone/test-plan.ts';

import { ownedCallback, callbackOrigin as origin } from '../../test-support/callback-source.ts';

import { observationPlan } from '../../test-support/observation-lifetime.ts';
import {
    sourceFixture,
    sourceSymbol,
    sourceTree,
    sourceMember,
    sourceProperty
} from '../../test-support/native-source-fixture.ts';
import { testDouble } from '../test/test.entry-point.ts';
import { resolveBodyOrigin } from './source-ownership.ts';
import { collectOriginalAssertions } from './original-assertions.ts';
import { nativeReference } from './native-reference.ts';

function bodyOptions(body: ArrowFunction): ObjectLiteralExpression {
    return factory.createObjectLiteralExpression([ sourceProperty('body', body) ]);
}
export const testNode = suite('isolated callback source ownership', [
    test('retains unknown source anchors in translation failures', async function (scope) {
        const fixture = ownedCallback('test', function (body) {
            return [ body ];
        });
        const selected = fixture.plan.cases[0];
        const result = await collectOriginalAssertions(fixture.analysis, {
            ...fixture.plan,
            cases: [ { ...selected, bodyOrigin: { ...origin(fixture), location: { kind: 'unknown' } } } ]
        });
        scope.assert.equal(result.issues.length, 1);
        scope.assert.deepEqual<unknown, unknown>(result.issues[0]?.owner, selected.workId);
        scope.assert.equal(
            result.issues[0]?.reason,
            'Cannot locate body of "owned case" at unknown source: Type-test checking requires a known callback source location.'
        );
        return scope.assert.collect();
    }),
    test('propagates unexpected compiler failures', async function (scope) {
        const fixture = ownedCallback('test', function (body) {
            return [ body ];
        });
        const checker = {
            ...fixture.analysis.checker,
            getResolvedSignature: testDouble.rejects(new Error('Compiler unavailable'))
        };
        await scope.assert.rejects(async function () {
            await collectOriginalAssertions({ ...fixture.analysis, checker }, fixture.plan);
        }, { message: 'Compiler unavailable' });
        return scope.assert.collect();
    }),
    table({
        title: 'resolves positional callbacks without execution',
        cases: [ 'test', 'withResource', 'withResources', 'withRuntime' ],
        caseTitle(name) {
            return name;
        },
        async test(scope) {
            const name = scope.parameters;

            const fixture = ownedCallback(name, function (body) {
                return [ factory.createStringLiteral('case', TokenFlags.None), body ];
            });
            scope.assert.equal(await resolveBodyOrigin(fixture.analysis, origin(fixture)), fixture.body);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'resolves explicit body options',
        cases: [ 'createTestCase', 'unknownAuthoring' ],
        caseTitle(name) {
            return name;
        },
        async test(scope) {
            const name = scope.parameters;

            const fixture = ownedCallback(name, function (body) {
                return [ bodyOptions(body) ];
            });
            scope.assert.equal(await resolveBodyOrigin(fixture.analysis, origin(fixture)), fixture.body);
            return scope.assert.collect();
        }
    }),
    test('resolves parameterized callback declarations', async function (scope) {
        const fixture = ownedCallback('defineParameterizedTestBody', function (body) {
            return [ body ];
        });
        scope.assert.equal(await resolveBodyOrigin(fixture.analysis, origin(fixture)), fixture.body);
        return scope.assert.collect();
    }),
    test('resolves explicit table callback options', async function (scope) {
        const fixture = ownedCallback('table', function (body) {
            return [ factory.createObjectLiteralExpression([ sourceProperty('test', body) ]) ];
        });
        scope.assert.equal(await resolveBodyOrigin(fixture.analysis, origin(fixture)), fixture.body);
        return scope.assert.collect();
    }),
    test('rejects absent arguments and absent body properties', async function (scope) {
        const empty = ownedCallback('test', function () {
            return [];
        });
        await scope.assert.rejects(async function () {
            await resolveBodyOrigin(empty.analysis, origin(empty));
        }, { message: 'Callback construction has no arguments.' });
        const absent = ownedCallback('createTestCase', function () {
            return [ factory.createObjectLiteralExpression([]) ];
        });
        await scope.assert.rejects(async function () {
            await resolveBodyOrigin(absent.analysis, origin(absent));
        }, { message: 'Callback definition has no explicit body source.' });
        return scope.assert.collect();
    }),
    test('rejects options whose later spreads can replace the callback', async function (scope) {
        const fixture = ownedCallback('createTestCase', function (body) {
            return [ factory.createObjectLiteralExpression([
                sourceProperty('body', body),
                factory.createSpreadAssignment(factory.createIdentifier('unknown'))
            ]) ];
        });
        await scope.assert.rejects(async function () {
            await resolveBodyOrigin(fixture.analysis, origin(fixture));
        }, { message: 'Callback options contain a potentially overriding property.' });
        return scope.assert.collect();
    }),
    test('rejects options with non-object source ownership', async function (scope) {
        const fixture = ownedCallback('createTestCase', function () {
            return [ factory.createStringLiteral('options', TokenFlags.None) ];
        });
        await scope.assert.rejects(async function () {
            await resolveBodyOrigin(fixture.analysis, origin(fixture));
        }, { message: 'Unsupported callback options expression.' });
        return scope.assert.collect();
    }),
    test('translates owned callback modules and deduplicates their owners', async function (scope) {
        const fixture = ownedCallback('test', function (body) {
            return [ factory.createStringLiteral('case', TokenFlags.None), body ];
        });
        const result = await collectOriginalAssertions(fixture.analysis, {
            ...fixture.plan,
            cases: [ fixture.plan.cases[0], fixture.plan.cases[0] ]
        });
        scope.assert.equal(result.modules.length, 1);
        scope.assert.equal(result.modules[0]?.originalText, fixture.body.getSourceFile().text);
        scope.assert.equal(result.bodies.length, 1);
        scope.assert.deepEqual(result.sites, []);
        return scope.assert.collect();
    }),
    test('requires ownership for executable cases and ignores skipped ones', async function (scope) {
        const fixture = sourceFixture();
        const original = observationPlan();
        const plan: TestPlan = { ...original, cases: [ { ...original.cases[0], bodyOrigin: null } ] };
        const result = await collectOriginalAssertions(fixture.analysis, plan);
        scope.assert.partialDeepEqual<unknown, unknown>(result.issues, [ {
            owner: plan.cases[0].workId,
            reason: 'Selected type-test case has no callback source ownership.'
        } ]);
        const selected = { ...plan.cases[0], execution: { kind: 'skip' as const, reason: 'unsupported' } };
        scope.assert.deepEqual(await collectOriginalAssertions(fixture.analysis, { ...plan, cases: [ selected ] }), {
            modules: [],
            sites: [],
            issues: [],
            bodies: []
        });
        return scope.assert.collect();
    }),
    test('retains source anchors in ownership failures', async function (scope) {
        const fixture = ownedCallback('test', function () {
            return [];
        });
        const result = await collectOriginalAssertions(fixture.analysis, fixture.plan);
        scope.assert.equal(result.issues.length, 1);
        scope.assert.deepEqual<unknown, unknown>(result.issues[0]?.owner, fixture.plan.cases[0].workId);
        scope.assert.equal(
            result.issues[0]?.reason,
            'Cannot locate body of "owned case" at /project/case.ts:1:1: Callback construction has no arguments.'
        );
        return scope.assert.collect();
    }),
    table({
        title: 'recognizes references by exported symbol identity',
        cases: [ 'equal', 'assignableTo' ] as const,
        caseTitle(name) {
            return name;
        },
        async test(scope) {
            const fixture = sourceFixture();
            const symbol = sourceSymbol('types', []);
            fixture.bindName('alias', symbol);
            fixture.addRelationExport(symbol);
            const [ actual, expected ] = [
                factory.createKeywordTypeNode(SyntaxKind.StringKeyword),
                factory.createKeywordTypeNode(SyntaxKind.StringKeyword)
            ];
            const subject = factory.createCallExpression(
                sourceMember(factory.createIdentifier('alias'), 'of'),
                undefined,
                [ actual ],
                [],
                NodeFlags.None
            );
            const reference = sourceTree(factory.createCallExpression(
                sourceMember(subject, scope.parameters),
                undefined,
                [ expected ],
                [],
                NodeFlags.None
            ));
            const result = await nativeReference(fixture.analysis, reference);
            scope.assert.deepEqual(result, {
                kind: 'relation',
                relation: scope.parameters,
                negated: false,
                actual: { kind: 'type', node: actual },
                expected
            });
            return scope.assert.collect();
        }
    })
]);
