import { P } from 'ts-pattern';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { isAssignableTo } from '../../test-support/type-relations.ts';
import { matches, type ArgumentMatcher, rule, testDouble } from './doubles.entry-point.ts';

type LoadOptions = { readonly limit: number; };
type Client = { readonly id: string; };
type ClientConstructor = new (id: string) => Client;
type Role = 'admin' | 'guest';
type RoleOptions = { readonly role: Role; };
type Load = (id: string, options: LoadOptions) => string;

export const testNode = suite('typed argument patterns', [
    test('preserves compatible patterns and return types', function (scope) {
        const inferredResult = isAssignableTo<ArgumentMatcher>()(matches(P.string));
        scope.assert(types.equal<typeof inferredResult, true>());
        const inferredResult2 = isAssignableTo<ArgumentMatcher>()(matches(P._));
        scope.assert(types.equal<typeof inferredResult2, true>());
        const config = {
            rules: [ rule.when(matches(P.string), matches({ limit: P.number })).returns('found') ]
        };
        scope.assert(types.acceptsCall, function () {
            return testDouble<Load>(config);
        });
        const load = testDouble<Load>(config);
        const loadResult = load('id', { limit: 1 });
        scope.assert(types.equal<typeof loadResult, string>());
        return scope.assert.collect();
    }),
    test('supports nested wildcards and collections', function (scope) {
        scope.assert(types.acceptsCall, function () {
            return testDouble<Load>({
                rules: [ rule.when(matches(P.string), matches({ limit: P._ })).returns('found') ]
            });
        });
        const mapPattern = P.map(P.string, P._);
        scope.assert(types.acceptsCall, function () {
            return testDouble<(values: ReadonlyMap<string, string>) => string>({
                rules: [ rule.when(matches(mapPattern)).returns('found') ]
            });
        });
        return scope.assert.collect();
    }),
    test('supports primitive matchers for literal unions', function (scope) {
        scope.assert(types.acceptsCall, function () {
            return testDouble<(role: Role) => string>({
                rules: [ rule.when(matches(P.string)).returns('found') ]
            });
        });
        scope.assert(types.acceptsCall, function () {
            return testDouble<(options: RoleOptions) => string>({
                rules: [ rule.when(matches({ role: P.string })).returns('found') ]
            });
        });
        scope.assert(types.rejectsCall('argument-type'), function () {
            return testDouble<(role: Role) => string>({
                rules: [ rule.when(matches('root')).returns('found') ]
            });
        });
        return scope.assert.collect();
    }),
    test('rejects incompatible patterns and results', function (scope) {
        scope.assert(types.rejectsCall('argument-type'), function () {
            return testDouble<Load>({
                rules: [ rule.when(matches(P.number)).returns('found') ]
            });
        });
        scope.assert(types.rejectsCall('argument-type'), function () {
            return testDouble<Load>({
                rules: [ rule.when(matches(P.string), matches({ limit: P.string })).returns('found') ]
            });
        });
        scope.assert(
            types.rejectsCall('argument-type'),
            function () {
                return testDouble<Load>({ rules: [ rule.when(matches(P.string)).returns(1) ] });
            }
        );
        return scope.assert.collect();
    }),
    test('supports wildcards optional arguments and constructors', function (scope) {
        scope.assert(types.acceptsCall, function () {
            return testDouble<(id?: string) => string>({
                rules: [ rule.when(matches(undefined)).returns('found') ]
            });
        });
        scope.assert(types.acceptsCall, function () {
            return testDouble<(id: string, limit?: number) => string>({
                rules: [ rule.when(matches(P.string), matches(undefined)).returns('found') ]
            });
        });
        scope.assert(types.acceptsCall, function () {
            return testDouble<(id?: string) => string>({
                rules: [ rule.when(matches(P._)).returns('found') ]
            });
        });
        scope.assert(types.acceptsCall, function () {
            return testDouble<ClientConstructor>({
                rules: [ rule.whenConstructedWith(matches(P.string)).constructs({ id: 'client' }) ]
            });
        });
        return scope.assert.collect();
    })
]);
