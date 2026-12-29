import { suite, test } from '@overkill-dev/test';

import { rule } from './double-rule.ts';
import { testDouble } from './test-double.ts';

type ClientWithId = {
    readonly id: string;
};

export const testNode = suite('Test double construction', [
    test('construction rules can call custom answers', function (scope) {
        type ClientConstructor = new (id: string) => ClientWithId;

        const Client = testDouble<ClientConstructor>({
            rules: [
                rule.whenConstructedWith('client').calls(function createClient(...values: readonly unknown[]) {
                    return { id: String(values[0]) };
                })
            ]
        });

        scope.assert.deepEqual(Reflect.construct(Client, [ 'client' ]), { id: 'client' });

        return scope.assert.collect();
    }),
    test('construction rules can sequence answers', function (scope) {
        type ClientConstructor = new (id: string) => ClientWithId;

        const firstClient = { id: 'first' };
        const secondClient = { id: 'second' };
        const Client = testDouble<ClientConstructor>({
            rules: [
                rule.whenConstructedWith('ignored').sequence([
                    rule.constructs(firstClient),
                    rule.constructs(secondClient)
                ])
            ]
        });

        scope.assert.equal(Reflect.construct(Client, [ 'ignored' ]), firstClient);
        scope.assert.equal(Reflect.construct(Client, [ 'ignored' ]), secondClient);

        return scope.assert.collect();
    }),
    test('construction rules can throw', function (scope) {
        type ClientConstructor = new () => ClientWithId;

        const error = new Error('expected');
        const Client = testDouble<ClientConstructor>({
            rules: [ rule.onConstruction(0).throws(error) ]
        });

        scope.assert.throws(function constructThrownClient() {
            Reflect.construct(Client, []);
        }, { exact: error });

        return scope.assert.collect();
    }),
    test('constructor doubles throw TypeError when no behavior can answer', function (scope) {
        type ClientConstructor = new (id: string) => ClientWithId;

        const Client = testDouble<ClientConstructor>({
            rules: [ rule.whenConstructedWith('known').constructs({ id: 'known' }) ]
        });

        scope.assert.throws(function constructUnknownClient() {
            Reflect.construct(Client, [ 'unknown' ]);
        }, { message: 'test double has no configured behavior for this construction.' });

        return scope.assert.collect();
    }),
    test('constructor doubles reject primitive behavior answers', function (scope) {
        type ClientConstructor = new () => ClientWithId;

        const Client = testDouble<ClientConstructor>({
            answer() {
                return 'invalid' as unknown as ClientWithId;
            }
        });

        scope.assert.throws(function constructPrimitiveAnswer() {
            Reflect.construct(Client, []);
        }, { message: 'test double constructor behavior must return an object instance.' });
        scope.assert.equal(Client.firstConstruction?.instance, null);
        scope.assert.equal(Client.firstResult?.status, 'threw');

        return scope.assert.collect();
    })
]);
