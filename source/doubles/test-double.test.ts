import { suite, test } from '@overkill-dev/test';

import {
    answerFromBehavior,
    fallbackForInvocation,
    ruleMatches,
    type BehaviorRuntime,
    type Invocation
} from './double-behavior.ts';
import { rule } from './double-rule.ts';
import { testDouble } from './test-double.ts';

type PrimitiveConstructionFactory = (instance: unknown) => unknown;
type User = {
    readonly id: string;
};
type UserQuery = {
    readonly id: string;
    readonly profile: UserProfile;
};
type UserProfile = {
    readonly role: string;
};
type ClientWithId = {
    readonly id: string;
};
type ClientOptions = {
    readonly auth: ClientAuth;
    readonly baseUrl: string;
};
type ClientAuth = {
    readonly token: string;
};

async function collectAsyncValues(values: AsyncIterable<unknown>): Promise<readonly unknown[]> {
    return await Array.fromAsync(values);
}

function callInvocation(parameters: readonly unknown[], index: number): Invocation {
    return { arguments: parameters, index, kind: 'call' };
}

function constructionInvocation(parameters: readonly unknown[]): Invocation {
    return { arguments: parameters, index: 0, kind: 'construction' };
}

function behaviorRuntime(entries: readonly unknown[]): BehaviorRuntime {
    let index = 0;

    return {
        nextSequenceEntry() {
            const entry = entries[index];
            index += 1;

            return entry;
        },
        trackAsyncIterator() {
            throw new TypeError('Unexpected async iterator tracking.');
        },
        trackSyncIterator() {
            throw new TypeError('Unexpected iterator tracking.');
        }
    };
}

export const testNode = suite({
    title: 'Function test doubles',

    children: [
        test({
            title: 'creates an untyped callable double',

            body: function body(scope) {
                const anyValue = testDouble();

                scope.assert.equal(anyValue('ignored'), undefined);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'testDouble.returns() creates a fixed-return double',

            body: function body(scope) {
                const loadValue = testDouble.returns(42);

                scope.assert.equal(loadValue('ignored'), 42);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'testDouble.resolves() creates a fixed-resolution double',

            body: async function body(scope) {
                const loadValue = testDouble.resolves('value');

                scope.assert.equal(await loadValue('ignored'), 'value');

                return scope.assert.collect();
            }
        }),
        test({
            title: 'testDouble.rejects() creates a fixed-rejection double',

            body: async function body(
                scope
            ) {
                const error = new Error('expected');
                const loadValue = testDouble.rejects(error);

                await scope.assert.rejects(async function rejectValue() {
                    await loadValue('ignored');
                }, { exact: error });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'testDouble.throws() creates a fixed-throw double',

            body: function body(scope) {
                const error = new Error('expected');
                const loadValue = testDouble.throws(error);

                scope.assert.throws(function throwValue() {
                    loadValue('ignored');
                }, { exact: error });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'testDouble.constructs() creates a fixed-construction double',

            body: function body(scope) {
                type ClientInstance = {
                    readonly id: string;
                };

                const client: ClientInstance = { id: 'client' };
                const Client = testDouble.constructs(client);

                scope.assert.equal(new Client('ignored'), client);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'answerFromBehavior() handles modes and sequence fallthrough',

            body(scope) {
                const call = callInvocation([ 'match' ], 0);
                const construction = constructionInvocation([]);
                const callBehavior = rule.returns('value');

                scope.assert.deepEqual(answerFromBehavior(callBehavior, construction, behaviorRuntime([])), {
                    answered: false
                });
                scope.assert.deepEqual(
                    answerFromBehavior(rule.sequence([ 'value', 'unused' ]), call, behaviorRuntime([])),
                    {
                        answered: false
                    }
                );
                scope.assert.deepEqual(
                    answerFromBehavior(rule.sequence([ 'value', 'unused' ]), call, behaviorRuntime([ 'value' ])),
                    {
                        answered: true,
                        value: 'value'
                    }
                );

                return scope.assert.collect();
            }
        }),
        test({
            title: 'ruleMatches() handles invocation kind, argument, and index criteria',

            body(scope) {
                const argumentRule = rule.when({ id: 'expected' }).returns('value');
                const indexRule = rule.onCall(1).returns('value');

                scope.assert.equal(ruleMatches(argumentRule, constructionInvocation([ { id: 'expected' } ])), false);
                scope.assert.equal(ruleMatches(argumentRule, callInvocation([], 0)), false);
                scope.assert.equal(
                    ruleMatches(argumentRule, callInvocation([ { id: 'expected', extra: true } ], 0)),
                    true
                );
                scope.assert.equal(ruleMatches(indexRule, callInvocation([ 'ignored' ], 0)), false);
                scope.assert.equal(ruleMatches(indexRule, callInvocation([ 'ignored' ], 1)), true);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'fallbackForInvocation() selects direct and invocation-specific fallbacks',

            body(scope) {
                const directFallback = rule.returns('direct');
                const callFallback = rule.returns('call');

                scope.assert.equal(fallbackForInvocation(directFallback, callInvocation([], 0)), directFallback);
                scope.assert.equal(fallbackForInvocation({ call: callFallback }, callInvocation([], 0)), callFallback);
                scope.assert.equal(fallbackForInvocation({ call: callFallback }, constructionInvocation([])), null);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rule fixed behavior markers expose direct results',

            async body(
                scope
            ) {
                const error = new Error('expected');
                const client = { id: 'client' };

                scope.assert.equal(rule.returns('value').result(), 'value');
                scope.assert.equal(await rule.resolves('value').result(), 'value');
                scope.assert.equal(rule.constructs(client).result(), client);
                await scope.assert.rejects(async function rejectRuleResult() {
                    await rule.rejects(error).result();
                }, { exact: error });
                scope.assert.throws(function throwRuleResult() {
                    rule.throws(error).result();
                }, { exact: error });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rule generator markers expose result iterators and guarded markers',

            async body(scope) {
                const values = rule.yields([ 'a', 'b' ], 'done').result();
                const asyncValues = rule.yieldsAsync([ 'c', 'd' ], 'done').result();

                scope.assert.deepEqual(Array.from(values), [ 'a', 'b' ]);
                scope.assert.deepEqual(await collectAsyncValues(asyncValues), [ 'c', 'd' ]);
                scope.assert.throws(function callRuleMarker() {
                    rule
                        .calls(function answer() {
                            return 'value';
                        })
                        .result();
                }, { message: 'calls result marker should not be called.' });
                scope.assert.throws(function sequenceRuleMarker() {
                    rule.sequence([ 'a', 'b' ]).result();
                }, { message: 'sequence result marker should not be called.' });
                scope.assert.throws(function yieldsFromRuleMarker() {
                    rule
                        .yieldsFrom(function* yieldValues() {
                            yield 'value';
                        })
                        .result();
                }, { message: 'yieldsFrom result marker should not be called.' });
                scope.assert.throws(function yieldsAsyncFromRuleMarker() {
                    rule
                        .yieldsAsyncFrom(async function* yieldAsyncValues() {
                            yield 'value';
                        })
                        .result();
                }, { message: 'yieldsAsyncFrom result marker should not be called.' });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'created doubles reject wrong invocation modes',

            body: function body(
                scope
            ) {
                const loadValue = testDouble.returns('value');
                const Client = testDouble.constructs({ id: 'client' });
                const LoadValue = loadValue as unknown as new () => unknown;

                scope.assert.throws(function constructCallableDouble() {
                    scope.assert.equal(new LoadValue(), undefined);
                }, { message: 'test double is not a constructor.' });
                scope.assert.throws(function callConstructorDouble() {
                    (Client as unknown as () => unknown)();
                }, { message: 'Class constructor TestDouble cannot be invoked without new.' });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'testDouble.constructs() rejects primitive instances at runtime',

            body: function body(scope) {
                const createConstructorDouble = testDouble.constructs as unknown as PrimitiveConstructionFactory;

                scope.assert.throws(function constructPrimitive() {
                    createConstructorDouble(1);
                }, { message: 'testDouble.constructs() requires an object instance.' });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rule.when() matches partial-deep argument prefixes',

            body: function body(scope) {
                type LoadUser = (query: UserQuery, scope: string) => User;

                const adminUser = { id: 'admin' };
                const guestUser = { id: 'guest' };
                const loadUser = testDouble<LoadUser>({
                    rules: [
                        rule.when({ id: 'admin' }).returns(adminUser),
                        rule.when({ profile: { role: 'guest' } }, 'read').returns(guestUser)
                    ]
                });

                scope.assert.equal(loadUser({ id: 'admin', profile: { role: 'owner' } }, 'write'), adminUser);
                scope.assert.equal(loadUser({ id: 'guest-id', profile: { role: 'guest' } }, 'read'), guestUser);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rule.whenConstructedWith() matches partial-deep constructor argument prefixes',

            body: function body(scope) {
                type ClientConstructor = new (options: ClientOptions, retries: number) => ClientWithId;

                const client = { id: 'primary' };
                const Client = testDouble<ClientConstructor>({
                    rules: [
                        rule.whenConstructedWith({ auth: { token: 'primary' } }).constructs(client)
                    ]
                });

                scope.assert.equal(
                    new Client({ auth: { token: 'primary' }, baseUrl: 'https://api.example.test' }, 3),
                    client
                );

                return scope.assert.collect();
            }
        }),
        test({
            title: 'ordered call rules use zero-based indexes',

            body(scope) {
                type LoadValue = () => string;

                const loadValue = testDouble<LoadValue>({
                    rules: [
                        rule.onCall(1).returns('second'),
                        rule.onCall(0).returns('first')
                    ]
                });

                scope.assert.equal(loadValue(), 'first');
                scope.assert.equal(loadValue(), 'second');

                return scope.assert.collect();
            }
        }),
        test({
            title: 'ordered construction rules use zero-based indexes',

            body: function body(scope) {
                type ClientConstructor = new () => ClientWithId;

                const firstClient = { id: 'first' };
                const secondClient = { id: 'second' };
                const clientConstructor = testDouble<ClientConstructor>({
                    rules: [
                        rule.onConstruction(1).constructs(secondClient),
                        rule.onConstruction(0).constructs(firstClient)
                    ]
                });

                scope.assert.equal(Reflect.construct(clientConstructor, []), firstClient);
                scope.assert.equal(Reflect.construct(clientConstructor, []), secondClient);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rules are evaluated in order and exhausted sequences fall through',

            body: function body(scope) {
                type LoadValue = (id: string) => string;

                const loadValue = testDouble<LoadValue>({
                    rules: [
                        rule.when('fixed').returns('first match'),
                        rule.when('fixed').returns('later match'),
                        rule.when('sequenced').sequence([ 'a', 'b' ]),
                        rule.when('sequenced').returns('after sequence')
                    ]
                });

                scope.assert.equal(loadValue('fixed'), 'first match');
                scope.assert.equal(loadValue('sequenced'), 'a');
                scope.assert.equal(loadValue('sequenced'), 'b');
                scope.assert.equal(loadValue('sequenced'), 'after sequence');

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rule.sequence() treats raw array values as returns entries',

            body: function body(scope) {
                type LoadValue = () => string;

                const loadValue = testDouble<LoadValue>({
                    fallback: rule.sequence([ 'a', 'b' ])
                });

                scope.assert.equal(loadValue(), 'a');
                scope.assert.equal(loadValue(), 'b');

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rule.sequence() supports async behavior entries',

            body: async function body(scope) {
                type LoadValue = () => Promise<string>;

                const loadValue = testDouble<LoadValue>({
                    fallback: rule.sequence([
                        rule.resolves('a'),
                        rule.resolves('b')
                    ])
                });

                scope.assert.equal(await loadValue(), 'a');
                scope.assert.equal(await loadValue(), 'b');

                return scope.assert.collect();
            }
        }),
        test({
            title: 'fallback can configure call and construction defaults together',

            body: function body(scope) {
                type ClientFactory = {
                    (baseUrl: string): ClientWithId;
                    new (baseUrl: string): ClientWithId;
                };

                const calledClient = { id: 'called' };
                const constructedClient = { id: 'constructed' };
                const clientFactory = testDouble<ClientFactory>({
                    fallback: {
                        call: rule.returns(calledClient),
                        construction: rule.constructs(constructedClient)
                    }
                });

                scope.assert.equal(clientFactory('https://api.example.test'), calledClient);
                scope.assert.equal(Reflect.construct(clientFactory, [ 'https://api.example.test' ]), constructedClient);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'answer receives invocation arguments, index, and kind',

            body: function body(
                scope
            ) {
                type ClientFactory = {
                    (id: string): string;
                    new (id: string): ClientWithId;
                };

                const constructedClient = { id: 'constructed' };
                const seen: unknown[] = [];
                const clientFactory = testDouble<ClientFactory>({
                    answer(invocation) {
                        seen.push(invocation);

                        return invocation.kind === 'call'
                            ? `${invocation.index}:${invocation.arguments[0]}`
                            : constructedClient;
                    }
                });

                scope.assert.equal(clientFactory('a'), '0:a');
                scope.assert.equal(clientFactory('b'), '1:b');
                scope.assert.equal(Reflect.construct(clientFactory, [ 'c' ]), constructedClient);
                scope.assert.deepEqual(seen, [
                    { arguments: [ 'a' ], index: 0, kind: 'call' },
                    { arguments: [ 'b' ], index: 1, kind: 'call' },
                    { arguments: [ 'c' ], index: 0, kind: 'construction' }
                ]);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'ordered rules reject invalid indexes at runtime',

            body: function body(scope) {
                scope.assert.throws(function createNegativeCallRule() {
                    rule.onCall(-1);
                }, { message: 'ordered double rules require a non-negative integer index.' });
                scope.assert.throws(function createFractionalConstructionRule() {
                    rule.onConstruction(1.5);
                }, { message: 'ordered double rules require a non-negative integer index.' });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'configured doubles throw TypeError when no behavior can answer',

            body: function body(scope) {
                type LoadValue = (id: string) => string;

                const loadValue = testDouble<LoadValue>({
                    rules: [ rule.when('known').returns('value') ]
                });

                scope.assert.throws(function loadUnknownValue() {
                    loadValue('unknown');
                }, { message: 'test double has no configured behavior for this call.' });

                return scope.assert.collect();
            }
        })
    ]
});
