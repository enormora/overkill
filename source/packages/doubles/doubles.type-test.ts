import { suite, test } from '../test/test.entry-point.ts';
import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import type { AssertAssertionFacade } from '../engine/engine.entry-point.ts';
import { type IsAssignable, isEqualTo } from '../../test-support/type-relations.ts';
import {
    doubleUsage,
    rule,
    testDouble,
    type DoubleCall,
    type DoubleConstruction,
    type DoubleHistory,
    type DoubleIteratorEvent,
    type DoubleResult,
    type TestDouble
} from './doubles.entry-point.ts';

type User = {
    readonly id: string;
    readonly name: string;
};

type Client = {
    readonly baseUrl: string;
};

type LoadUser = (id: string, includeDeleted: boolean) => User;
type SaveUser = (user: User) => Promise<User>;
type UntypedDouble<Result> = TestDouble<(...arguments_: readonly unknown[]) => Result>;
type LoadEvents = (id: string) => Generator<string, number, boolean>;
type LoadEventProtocolArguments = readonly [] | readonly [boolean] | readonly [number] | readonly [unknown];
type LoadAsyncEvents = (id: string) => AsyncGenerator<string, number, boolean>;
type ClientConstructor = new (baseUrl: string) => Client;
type ScopeReceiver = {
    readonly scope: string;
};
type ScopedLoadUser = (this: ScopeReceiver, id: string) => User;
type ClientFactory = {
    (baseUrl: string): Client;
    new (baseUrl: string): Client;
};
type OverloadedLoad = {
    (id: string): User;
    (id: number, includeDeleted: boolean): Client;
};
type ClientConstructorOptions = {
    readonly baseUrl: string;
    readonly timeout: number;
};
type OverloadedClientConstructor = {
    new (baseUrl: string): Client;
    new (options: ClientConstructorOptions): ClientWithTimeout;
};
type ClientWithTimeout = Client & {
    readonly timeout: number;
};
type NumberLoadArguments = Parameters<(id: number, includeDeleted: boolean) => Client>;
type StringLoadArguments = Parameters<(id: string) => User>;
type OptionsConstructionArguments = ConstructorParameters<new (options: ClientConstructorOptions) => ClientWithTimeout>;
type StringConstructionArguments = ConstructorParameters<new (baseUrl: string) => Client>;
type ExpectedClientFactoryInteraction = {
    readonly call: DoubleCall<Parameters<ClientFactory>, Client>;
    readonly construction: DoubleConstruction<ConstructorParameters<ClientFactory>, Client>;
    readonly missing: null;
}[
    keyof {
        readonly call: unknown;
        readonly construction: unknown;
        readonly missing: unknown;
    }
];
type ExpectedOverloadedCall = {
    readonly numberCall: DoubleCall<NumberLoadArguments, Client>;
    readonly stringCall: DoubleCall<StringLoadArguments, User>;
    readonly missing: null;
}[
    keyof {
        readonly numberCall: unknown;
        readonly stringCall: unknown;
        readonly missing: unknown;
    }
];
type ExpectedOverloadedConstruction = {
    readonly stringConstruction: DoubleConstruction<StringConstructionArguments, Client>;
    readonly optionsConstruction: DoubleConstruction<OptionsConstructionArguments, ClientWithTimeout>;
    readonly missing: null;
}[
    keyof {
        readonly stringConstruction: unknown;
        readonly optionsConstruction: unknown;
        readonly missing: unknown;
    }
];

const user: User = { id: '1', name: 'Ada' };
const client: Client = { baseUrl: 'https://api.example.test' };
const clientWithTimeout: ClientWithTimeout = { baseUrl: 'https://api.example.test', timeout: 500 };
declare const assertFacade: AssertAssertionFacade;

export const testNode = suite('Test doubles, call history, and usage assertions', [
    suite('fixed doubles', [
        test('creates an untyped default double', function (scope) {
            const value = testDouble();

            scope.assert(types.equal<IsEqual<typeof value, UntypedDouble<unknown>>, true>());
            const valueResult = value('id');
            scope.assert(types.equal<typeof valueResult, unknown>());
            return scope.assert.collect();
        }),
        test('preserves explicit default double signatures', function (scope) {
            const typed = testDouble<LoadUser>();

            scope.assert(types.equal<IsEqual<typeof typed, TestDouble<LoadUser>>, true>());
            return scope.assert.collect();
        }),
        test('allows calls matching explicit default double signatures', function (scope) {
            const typed = testDouble<LoadUser>();

            scope.assert(types.acceptsCall, function () {
                return typed('1', false);
            });
            return scope.assert.collect();
        }),
        test('creates fixed-return doubles', function (scope) {
            const untyped = testDouble.returns(user);
            const typed = testDouble.returns<LoadUser>(user);

            scope.assert(types.equal<IsEqual<typeof untyped, UntypedDouble<User>>, true>());
            scope.assert(types.equal<IsEqual<typeof typed, TestDouble<LoadUser>>, true>());
            scope.assert(types.acceptsCall, function () {
                return typed('1', false);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return typed(1, false);
            });
            const inferredResult5 = isEqualTo<User>()(typed('1', false));
            scope.assert(types.equal<typeof inferredResult5, true>());
            return scope.assert.collect();
        }),
        test('creates fixed void-return doubles', function (scope) {
            const voidCallback = testDouble.returns<() => void>();

            scope.assert(types.equal<IsEqual<typeof voidCallback, TestDouble<() => void>>, true>());
            return scope.assert.collect();
        }),
        test('creates fixed-resolution doubles', function (scope) {
            const untyped = testDouble.resolves(user);
            const typed = testDouble.resolves<SaveUser>(user);

            scope.assert(types.equal<IsEqual<typeof untyped, UntypedDouble<Promise<User>>>, true>());
            scope.assert(types.equal<IsEqual<typeof typed, TestDouble<SaveUser>>, true>());
            scope.assert(types.acceptsCall, async function () {
                return typed(user);
            });
            scope.assert(types.rejectsCall('argument-type'), async function () {
                return typed('user');
            });
            const inferredResult9 = isEqualTo<Promise<User>>()(typed(user));
            scope.assert(types.equal<typeof inferredResult9, true>());
            scope.assert(types.rejectsCall('argument-type'), function () {
                return testDouble.resolves<LoadUser>(user);
            });
            return scope.assert.collect();
        }),
        test('creates fixed-rejection doubles', function (scope) {
            const untyped = testDouble.rejects(new Error('expected'));
            const typed = testDouble.rejects<SaveUser>(new Error('expected'));

            scope.assert(types.equal<IsEqual<typeof untyped, UntypedDouble<Promise<never>>>, true>());
            scope.assert(types.equal<IsEqual<typeof typed, TestDouble<SaveUser>>, true>());
            scope.assert(types.acceptsCall, async function () {
                return typed(user);
            });
            const inferredResult12 = isEqualTo<Promise<User>>()(typed(user));
            scope.assert(types.equal<typeof inferredResult12, true>());
            scope.assert(types.rejectsCall('argument-type'), function () {
                return testDouble.rejects<LoadUser>(new Error('expected'));
            });
            return scope.assert.collect();
        }),
        test('creates fixed-throw doubles', function (scope) {
            const untyped = testDouble.throws(new Error('expected'));
            const typed = testDouble.throws<LoadUser>(new Error('expected'));

            scope.assert(types.equal<IsEqual<typeof untyped, UntypedDouble<never>>, true>());
            scope.assert(types.equal<IsEqual<typeof typed, TestDouble<LoadUser>>, true>());
            scope.assert(types.acceptsCall, function () {
                return typed('1', false);
            });
            const inferredResult15 = isEqualTo<User>()(typed('1', false));
            scope.assert(types.equal<typeof inferredResult15, true>());
            scope.assert(types.rejectsCall('argument-type'), function () {
                return testDouble.throws<SaveUser>(new Error('expected'));
            });
            return scope.assert.collect();
        }),
        test('creates fixed-construction doubles', function (scope) {
            const untyped = testDouble.constructs(client);
            const TypedClient = testDouble.constructs<ClientConstructor>(client);

            scope.assert(
                types.equal<
                    IsEqual<typeof untyped, TestDouble<new (...arguments_: readonly unknown[]) => Client>>,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<typeof TypedClient, TestDouble<ClientConstructor>>, true>());
            const inferredResult18 = isEqualTo<Client>()(new TypedClient('https://api.example.test'));
            scope.assert(types.equal<typeof inferredResult18, true>());
            return scope.assert.collect();
        })
    ]),
    suite('fixed generator doubles', [
        test('creates fixed sync generator doubles', function (scope) {
            const untyped = testDouble.yields([ 'created' ]);
            const typed = testDouble.yields<LoadEvents>([ 'created' ], 1);

            scope.assert(
                types.equal<
                    IsEqual<
                        typeof untyped,
                        TestDouble<(...arguments_: readonly unknown[]) => Generator<string, undefined, unknown>>
                    >,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<typeof typed, TestDouble<LoadEvents>>, true>());
            scope.assert(types.acceptsCall, function () {
                return typed('1');
            });
            const inferredResult21 = isEqualTo<Generator<string, number, boolean>>()(typed('1'));
            scope.assert(types.equal<typeof inferredResult21, true>());
            return scope.assert.collect();
        }),
        test('creates fixed sync generator doubles from sources', function (scope) {
            const fromSource = testDouble.yieldsFrom<LoadEvents>(function* loadEvents(id) {
                yield id;
                return 1;
            });

            scope.assert(types.equal<IsEqual<typeof fromSource, TestDouble<LoadEvents>>, true>());
            return scope.assert.collect();
        }),
        test('rejects non-generator fixed sync generator doubles', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return testDouble.yields<LoadUser>([ 'event' ]);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return testDouble.yields<LoadEvents>([ 'event' ], 'done');
            });
            return scope.assert.collect();
        }),
        test('creates fixed async generator doubles', function (scope) {
            const untyped = testDouble.yieldsAsync([ 'created' ]);
            const typed = testDouble.yieldsAsync<LoadAsyncEvents>([ 'created' ], 1);

            scope.assert(
                types.equal<
                    IsEqual<
                        typeof untyped,
                        TestDouble<(...arguments_: readonly unknown[]) => AsyncGenerator<string, undefined, unknown>>
                    >,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<typeof typed, TestDouble<LoadAsyncEvents>>, true>());
            scope.assert(types.acceptsCall, function () {
                return typed('1');
            });
            const inferredResult25 = isEqualTo<AsyncGenerator<string, number, boolean>>()(typed('1'));
            scope.assert(types.equal<typeof inferredResult25, true>());
            return scope.assert.collect();
        }),
        test('creates fixed async generator doubles from sources', function (scope) {
            const fromAsyncSource = testDouble.yieldsAsyncFrom<LoadAsyncEvents>(async function* loadEvents(id) {
                yield id;
                return 1;
            });
            const fromSyncSource = testDouble.yieldsAsyncFrom<LoadAsyncEvents>(function* loadEvents(id) {
                yield id;
                return 1;
            });

            scope.assert(types.equal<IsEqual<typeof fromAsyncSource, TestDouble<LoadAsyncEvents>>, true>());
            scope.assert(types.equal<IsEqual<typeof fromSyncSource, TestDouble<LoadAsyncEvents>>, true>());
            return scope.assert.collect();
        }),
        test('rejects non-generator fixed async generator doubles', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return testDouble.yieldsAsync<LoadUser>([ 'event' ]);
            });
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    return testDouble.yieldsAsync<LoadAsyncEvents>([ 'event' ], 'done');
                }
            );
            return scope.assert.collect();
        })
    ]),
    suite('history types', [
        test('exposes typed history counts and reset on callable doubles', function (scope) {
            const loadUser = testDouble<LoadUser>();

            scope.assert(types.equal<IsAssignable<typeof loadUser, DoubleHistory<LoadUser>>, true>());
            scope.assert(types.equal<typeof loadUser.callCount, number>());
            scope.assert(types.equal<typeof loadUser.interactionCount, number>());
            scope.assert(types.equal<IsEqual<typeof loadUser.reset, () => void>, true>());
            scope.assert(types.rejectsCall('argument-count'), function () {
                loadUser.reset('history');
            });
            return scope.assert.collect();
        }),
        test('exposes typed call history records', function (scope) {
            const loadUser = testDouble<LoadUser>();
            const scopedLoadUser = testDouble<ScopedLoadUser>();
            const saveUser = testDouble<SaveUser>();

            scope.assert(
                types.equal<
                    [
                        IsEqual<typeof loadUser.calls, readonly DoubleCall<Parameters<LoadUser>, User>[]>,
                        IsEqual<typeof loadUser.firstCall, DoubleCall<Parameters<LoadUser>, User> | null>
                    ],
                    [true, true]
                >()
            );
            scope.assert(
                types.equal<IsEqual<typeof loadUser.lastCall, DoubleCall<Parameters<LoadUser>, User> | null>, true>()
            );
            const inferredResult33 = isEqualTo<DoubleCall<Parameters<LoadUser>, User> | null>()(loadUser.nthCall(0));
            scope.assert(types.equal<typeof inferredResult33, true>());
            scope.assert(
                types.equal<
                    IsEqual<
                        typeof scopedLoadUser.firstCall,
                        DoubleCall<Parameters<ScopedLoadUser>, User, ScopeReceiver> | null
                    >,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<typeof saveUser.firstResult, DoubleResult<Promise<User>> | null>, true>());
            return scope.assert.collect();
        }),
        test('exposes typed iterator history records', function (scope) {
            const loadEvents = testDouble.yields<LoadEvents>([ 'created' ], 1);
            const plain = testDouble.returns<LoadUser>(user);

            scope.assert(types.equal<typeof loadEvents.iteratorEventCount, number>());
            scope.assert(
                types.equal<
                    IsEqual<
                        typeof loadEvents.iteratorEvents,
                        readonly DoubleIteratorEvent<string, number, LoadEventProtocolArguments>[]
                    >,
                    true
                >()
            );
            scope.assert(
                types.equal<
                    IsEqual<
                        typeof loadEvents.firstIteratorEvent,
                        DoubleIteratorEvent<string, number, LoadEventProtocolArguments> | null
                    >,
                    true
                >()
            );
            const inferredResult38 = isEqualTo<
                DoubleIteratorEvent<string, number, LoadEventProtocolArguments> | null
            >()(
                loadEvents.nthIteratorEvent(0)
            );
            scope.assert(types.equal<typeof inferredResult38, true>());
            scope.assert(types.equal<IsEqual<typeof plain.firstIteratorEvent, DoubleIteratorEvent | null>, true>());
            return scope.assert.collect();
        }),
        test('exposes typed construction and aggregate interaction history', function (scope) {
            const Client = testDouble<ClientConstructor>({
                fallback: rule.constructs(client)
            });
            const ClientFactoryDouble = testDouble<ClientFactory>({
                fallback: {
                    call: rule.returns(client),
                    construction: rule.constructs(client)
                }
            });

            scope.assert(
                types.equal<
                    IsEqual<
                        typeof Client.constructions,
                        readonly DoubleConstruction<ConstructorParameters<ClientConstructor>, Client>[]
                    >,
                    true
                >()
            );
            scope.assert(
                types.equal<
                    IsEqual<
                        typeof Client.firstConstruction,
                        DoubleConstruction<ConstructorParameters<ClientConstructor>, Client> | null
                    >,
                    true
                >()
            );
            scope.assert(
                types.equal<
                    IsEqual<typeof ClientFactoryDouble.firstInteraction, ExpectedClientFactoryInteraction>,
                    true
                >()
            );
            const inferredResult43 = isEqualTo<ExpectedClientFactoryInteraction>()(
                ClientFactoryDouble.nthInteraction(0)
            );
            scope.assert(types.equal<typeof inferredResult43, true>());
            return scope.assert.collect();
        }),
        test('preserves overloads in history records up to the supported cap', function (scope) {
            const loadValue = testDouble<OverloadedLoad>();
            const Client = testDouble<OverloadedClientConstructor>({
                fallback: rule.constructs(clientWithTimeout)
            });

            scope.assert(types.equal<IsEqual<typeof loadValue.firstCall, ExpectedOverloadedCall>, true>());
            scope.assert(types.equal<IsEqual<typeof Client.firstConstruction, ExpectedOverloadedConstruction>, true>());
            return scope.assert.collect();
        })
    ]),
    suite('double usage assertions', [
        test('exports assertion references under one namespace', function (scope) {
            scope.assert(types.assignableTo<typeof doubleUsage.calledOnceWith, unknown>());
            scope.assert(types.hasKey<typeof doubleUsage, 'calledWithExactly'>());
            scope.assert(types.hasKey<typeof doubleUsage, 'yieldedExactly'>());
            scope.assert(types.hasKey<typeof doubleUsage, 'interactionOrder'>());
            scope.assert(types.lacksKey<typeof doubleUsage, 'returnedWith'>());
            return scope.assert.collect();
        }),
        suite('accepts doubles through the engine assert facade', [
            test('counts interactions and matches calls', function (scope) {
                const loadUser = testDouble<LoadUser>();
                const Client = testDouble<ClientConstructor>({
                    fallback: rule.constructs(client)
                });
                scope.assert(types.acceptsCall, function () {
                    assertFacade(doubleUsage.called, loadUser);
                });
                scope.assert(types.acceptsCall, function () {
                    assertFacade(doubleUsage.calledWith, loadUser, [ '1', false ]);
                });
                scope.assert(
                    types.acceptsCall,
                    function () {
                        assertFacade(doubleUsage.calledWithExactly, loadUser, [ '1', false ]);
                    }
                );
                scope.assert(types.acceptsCall, function () {
                    assertFacade(doubleUsage.calledWithPrefix, loadUser, [ '1' ]);
                });
                scope.assert(types.acceptsCall, function () {
                    assertFacade(doubleUsage.nthCallWith, loadUser, 0, [ '1', false ]);
                });
                scope.assert(
                    types.acceptsCall,
                    function () {
                        assertFacade(doubleUsage.constructedWith, Client, [ 'https://api.example.test' ]);
                    }
                );
                return scope.assert.collect();
            }),
            test('matches invocation and result evidence', function (scope) {
                const loadUser = testDouble<LoadUser>();
                scope.assert(types.acceptsCall, function () {
                    assertFacade(doubleUsage.callCount, loadUser, 1);
                });
                scope.assert(
                    types.acceptsCall,
                    function () {
                        assertFacade(doubleUsage.callOrder, [ loadUser, testDouble<LoadUser>() ]);
                    }
                );
                return scope.assert.collect();
            })
        ]),
        test('accepts generator doubles through the engine assert facade', function (scope) {
            scope.assert(
                types.acceptsCall,
                function () {
                    assertFacade(doubleUsage.yieldedExactly, testDouble.yields([ 'event' ]), [ 'event' ]);
                }
            );
            return scope.assert.collect();
        }),
        test('rejects empty prefix and short order arguments at compile time', function (scope) {
            const loadUser = testDouble<LoadUser>();

            scope.assert(
                types.rejectsCall('no-matching-overload'),
                async function () {
                    return assertFacade(doubleUsage.calledWithPrefix, loadUser, []);
                }
            );
            scope.assert(
                types.rejectsCall('no-matching-overload'),
                async function () {
                    return assertFacade(doubleUsage.callOrder, [ loadUser ]);
                }
            );
            scope.assert(
                types.rejectsCall('no-matching-overload'),
                async function () {
                    return assertFacade(doubleUsage.callCount, loadUser, '1');
                }
            );
            scope.assert(
                types.rejectsCall('no-matching-overload'),
                async function () {
                    return assertFacade(doubleUsage.yieldedExactly, loadUser, 'event');
                }
            );
            return scope.assert.collect();
        })
    ])
]);
