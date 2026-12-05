# Doubles

## Purpose

This document describes the concept for the `@overkill-dev/doubles` package.

The goal is not to recreate Sinon. The goal is to provide a small, TypeScript-first way to create explicit test doubles without pushing users toward method patching, module interception, or large mutable mock ecosystems.

## Position

Overkill should treat doubles as a separate first-party package family.

It should be:

- explicit-injection-first
- function-double-first
- TypeScript-first
- small enough for microtests
- strong enough for advanced per-call or per-argument behavior

It should not be built around:

- patching existing object methods
- module mocking
- global sandboxes
- restore registries as the main workflow
- multiple overlapping user-facing concepts like spy vs fake vs stub

## Recommended Primary Concept

The primary user-facing concept should be `testDouble()`.

Why `testDouble()`:

- it is explicit at the call site
- it avoids ambiguity with numeric doubling
- it still stays close to the package name
- it leaves room for one concept to cover both simple and advanced cases

## Recommended API Direction

The core should be a typed function double with:

- a function signature
- a constructor signature when the dependency is invoked with `new`
- recorded calls and results
- recorded construction attempts and constructed instances
- DX-friendly introspection on the instance itself
- optional behavior rules
- an optional fallback answer

The recommendation is to make the primary shape configuration-driven rather than
chain-driven. Simple fixed behavior uses static creation helpers on
`testDouble`, so behavior is still chosen at creation time rather than by
mutating a created double:

```ts
const log = testDouble.returns<() => void>();
const loadUser = testDouble.resolves<(id: string) => Promise<User>>(adminUser);
```

The type argument is the full function signature, not a separate args-tuple plus
return generic. Reading the call site as a function type literal is the most
familiar TypeScript shape, and matchers, `rule.when(...)`, and the answer-function
escape hatch can extract argument and return types via `Parameters<T>` and
`ReturnType<T>` internally without forcing that decomposition into the user-facing
generic.

The intended split is:

- static factory methods on `testDouble` for the common fixed-behavior cases
- configuration object plus rule composition for advanced behavior

Example direction:

```ts
import { doubleUsage, rule, testDouble } from '@overkill-dev/doubles';

const loadUser = testDouble<(id: string) => Promise<User>>({
    rules: [
        rule.when('admin').resolves(adminUser),
        rule.when('guest').resolves(guestUser),
        rule.onCall(3).rejects(new Error('flaky backend'))
    ],
    fallback: rule.rejects(new Error('unexpected user id'))
});
```

Rule helpers are namespaced under a single `rule` import rather than exported
individually. This avoids shadowing common user-side names like `when` and
`returns`, and keeps the rule-construction surface visible at every call site.
Inside the namespace the shape is fluent: `rule.when(...args)`,
`rule.whenConstructedWith(...args)`, and `rule.onCall(n)` start a rule and the
terminator (`.returns`, `.constructs`, `.resolves`, `.rejects`, `.throws`,
`.calls`) attaches the behavior. Behavior factories (`rule.returns`,
`rule.constructs`, `rule.resolves`, `rule.rejects`, `rule.throws`,
`rule.calls`, `rule.sequence`) are also reachable directly for use in
`fallback:` and as arguments to other helpers. `fallback` may be a single
behavior or a list of behavior rules when one double supports both call and
construction fallback behavior.

This gives one concept that handles:

- simple fixed returns
- promise resolution and rejection
- fresh sync and async generator results
- constructor simulation
- per-call sequencing
- per-argument behavior
- fallback behavior for unexpected invocations

If no explicit function type is provided, `testDouble()` should still be
valid. The default untyped path should use `unknown` rather than `any`, so
users can start untyped without silently giving up all type safety.

## Introspection Surface

DX-friendly introspection should be a first-class requirement, not an afterthought.

That means a test double instance should expose obvious information directly, for example:

- `interactionCount`
- `interactions`
- `firstInteraction`
- `lastInteraction`
- `nthInteraction(n)`
- `callCount`
- `calls`
- `firstCall`
- `lastCall`
- `nthCall(n)`
- `constructionCount`
- `constructions`
- `firstConstruction`
- `lastConstruction`
- `results`
- `firstResult`
- `lastResult`
- `iteratorEventCount`
- `iteratorEvents`
- `firstIteratorEvent`
- `lastIteratorEvent`
- `nthIteratorEvent(n)`

The goal is that a user can inspect a double naturally in a debugger or in an assertion without first learning a large helper API.

Example direction:

```ts
scope.assert.equal(saveUser.interactionCount, 2);
scope.assert.equal(saveUser.firstInteraction.arguments[0].id, '42');
scope.assert.equal(saveUser.lastResult.status, 'returned');
```

Use `callCount` and `constructionCount` when the invocation mode matters.
Use `interactionCount` when the test only cares that the collaborator was
used exactly once.

`reset()` clears recorded history and rewinds double-owned ordered behavior
state, including `rule.onCall`, `rule.onConstruction`, and `rule.sequence`.
It does not reset mutable state owned by user callbacks passed to `answer` or
`rule.calls(fn)`.

Generator dependencies should use explicit behavior factories:

```ts
const loadEvents = testDouble.yields<(id: string) => Generator<Event, Summary, Command>>(
    [ created, updated ],
    summary
);

const loadEventsFromSource = testDouble.yieldsFrom<
    (id: string) => Generator<Event, Summary, Command>
>(function* eventsFor(id) {
    return yield* eventSource(id);
});
```

`yields(values, returnValue)` and `yieldsAsync(values, returnValue)` use finite
readonly arrays and return a fresh tracked iterator per double call.
`yieldsFrom(factory)` and `yieldsAsyncFrom(factory)` call the factory lazily when
iteration starts, pass through the double call arguments, and delegate with
`yield*`. Async delegation may use a sync or async source.

Callback-style dependencies should use callback-named rule behavior rather than
generator-oriented `yields` names:

```ts
type ReadUser = (id: string, callback: (error: Error | null, user: User) => void) => undefined;

const readUser = testDouble<ReadUser>({
    fallback: rule.callsCallback(1, [ null, user ], undefined)
});
```

`callsCallback(index, arguments, returnValue, receiver?)` invokes the selected
callback before returning. `callsCallbackAsync(...)` returns first and invokes
the callback in a microtask. Receiver binding is available for callback
parameters with a declared `this` type.

Iterator tracking belongs to those first-party generator behaviors only. It
records `next`, `return`, and `throw` outcomes, including post-completion calls.
Reset clears iterator history and detaches already-created iterators from future
recording while letting them continue to run.

History properties are reserved names on double values. They are direct
non-enumerable own properties, so debugger and assertion reads work without
polluting `Object.keys(double)` or object spread.

Overloaded function and constructor history should be typed exactly up to
twelve overloads. Larger overload sets fall back to TypeScript's visible
signature behavior.

This is one of the places where Sinon remains strong: the instance objects are easy to inspect. Overkill should preserve that strength while keeping the rest of the API smaller and more coherent.

## Constructor Doubles

Some dependencies are constructor functions rather than plain functions. The
doubles concept should support them directly so tests can explicitly inject a
constructable collaborator without patching modules or classes.

The same `testDouble()` concept should cover constructor signatures:

```ts
type ClientConstructor = new (baseUrl: string) => Client;

const client = createClientFixture();
const Client = testDouble.constructs<ClientConstructor>(client);

const service = createService({ Client });

service.connect();

scope.assert(doubleUsage.constructedOnceWith, Client, [ 'https://api.example.test' ]);
scope.assert.equal(Client.firstConstruction.instance, client);
```

Constructor behavior should use construction-specific rule names so call
behavior and construction behavior stay distinct:

```ts
const primaryClient = createClientFixture();
const fallbackClient = createClientFixture();

const Client = testDouble<ClientConstructor>({
    rules: [ rule.whenConstructedWith('https://primary.example.test').constructs(primaryClient) ],
    fallback: rule.constructs(fallbackClient)
});
```

If a JavaScript dependency is both callable and constructable, the double should
record the invocation mode for every interaction:

```ts
type ClientFactory = {
    (baseUrl: string): Client;
    new (baseUrl: string): Client;
};

const Client = testDouble<ClientFactory>({
    fallback: {
        call: rule.returns(fallbackClient),
        construction: rule.constructs(primaryClient)
    }
});

const calledClient = Client('https://api.example.test');
const constructedClient = new Client('https://api.example.test');

scope.assert(doubleUsage.calledOnce, Client);
scope.assert(doubleUsage.constructedOnce, Client);
scope.assert.equal(calledClient, fallbackClient);
scope.assert.equal(constructedClient, primaryClient);
```

The doubles package should expose assertion references through a named
`doubleUsage` export. Tests pass those references to the engine-owned
assertion context:

- `scope.assert(doubleUsage.interactedOnce, double)`
- `scope.assert(doubleUsage.interactedOnceWith, double, args)`
- `scope.assert(doubleUsage.calledOnce, double)`
- `scope.assert(doubleUsage.calledOnceWith, double, args)`
- `scope.assert(doubleUsage.constructedOnce, double)`
- `scope.assert(doubleUsage.constructedOnceWith, double, args)`
- `scope.assert(doubleUsage.iterated, double)`
- `scope.assert(doubleUsage.iteratorEventCount, double, count)`
- `scope.assert(doubleUsage.yieldCount, double, count)`
- `scope.assert(doubleUsage.yieldedExactly, double, values)`
- `scope.assert(doubleUsage.disposed, disposable)`
- `scope.assert(doubleUsage.disposedOnce, disposable)`
- `scope.assert(doubleUsage.disposeCount, disposable, count)`
- `scope.assert(doubleUsage.disposeOrder, [ first, second ])`

These assertions should read construction records, not infer constructor usage
from return values. A double can return any object from a normal call, and that
must not count as construction.

## Native Protocol Doubles

Some JavaScript dependencies are protocol objects rather than functions. The
doubles package should cover the native protocols that are cumbersome to
implement correctly by hand:

- `testIterator`
- `testIterable`
- `testAsyncIterator`
- `testAsyncIterable`
- `testDisposable`
- `testAsyncDisposable`

`testIterator` models one consumable sync cursor. It should create a
well-formed iterator with `Iterator.from(...)`, then install tracked own
`next`, `return`, and `throw` method doubles so early-return values are
preserved. `testIterable` remains valuable because it models a reusable source:
each `[Symbol.iterator]()` call returns a fresh well-formed iterator.

Async iterator doubles should be structurally well formed with
`[Symbol.asyncIterator]()` returning themselves. Do not depend on
`AsyncIterator.from` until it is available in the supported runtime baseline.

Disposable doubles model `using` and `await using` directly:

```ts
const resource = testDisposable({
    dispose: { fallback: rule.throws(new Error('expected')) }
});

using value = resource;

scope.assert(doubleUsage.disposedOnce, resource);
scope.assert(doubleUsage.calledOnce, resource.dispose);
```

Protocol objects should not expose public aggregate history properties like
`calls`, `iteratorEvents`, or `reset`. Their protocol methods are inspectable
`TestDouble` functions, and `doubleUsage` may read hidden protocol metadata for
protocol-level iterator and disposal assertions.

## Why Not A Sinon-Style Surface

Sinon has useful power, but its surface teaches too many overlapping nouns and too much mutable chaining:

- `spy`
- `fake`
- `stub`
- `mock`
- sandbox and restore flows

For Overkill, that is the wrong shape. The package should expose one main concept and a few composable rule helpers.

Most real-world Sinon usage that matters here is already concentrated in a
narrow subset:

- `fake()`
- `stub()`
- `spy()`
- `.returns(...)`
- `.resolves(...)`
- `.rejects(reason)`
- `.throws(thrown)`
- `.callsFake(...)`
- `callCount`
- `firstCall.args`
- `secondCall.args`
- `lastCall.args`
- `getCall(n)`
- `calledBefore` / `calledAfter`

That is a much smaller surface than Sinon as a whole, and it supports the
Overkill direction of one main doubles concept instead of category sprawl.

## Suggested Core Pieces

The minimal shape worth exploring is:

- `testDouble()` for an untyped callable double
- `testDouble.returns<Fn>(value)`, `testDouble.constructs<Ctor>(instance)`,
    `testDouble.resolves<Fn>(value)`, `testDouble.rejects<Fn>(reason)`, and
    `testDouble.throws<Fn>(thrown)` for fixed behavior at creation time
- `testDouble<Fn>(config)` for advanced rule-driven behavior
- `rule.when(...args)` for arg-specific rules, with a fluent terminator that attaches behavior
- `rule.whenConstructedWith(...args)` for constructor-specific argument rules
- `rule.onCall(index)` for ordered rules, with a fluent terminator that attaches behavior
- `rule.returns(value)`
- `rule.constructs(instance)`
- `rule.resolves(value)`
- `rule.rejects(reason: unknown)`
- `rule.throws(thrown: unknown)`
- `rule.calls(fn)` for fully custom logic (the `answer` configuration field is the equivalent at the double level)
- `rule.sequence([...])` for successive results without verbose call-index rules

Example:

```ts
const nextToken = testDouble<() => string>({
    fallback: rule.sequence([ 'a', 'b', rule.throws(new Error('done')) ])
});
```

`throws` and `rejects` should accept any JavaScript thrown value or rejection
reason. That keeps doubles able to model existing dependencies that throw or
reject non-error values, such as `throw 'foo'`, while still allowing the
recommended `Error` instances for new code.

For more advanced cases:

```ts
const authorize = testDouble<(user: string, scope: string) => boolean>({
    answer(invocation) {
        if (invocation.arguments[0] === 'root') {
            return true;
        }
        if (invocation.arguments[1] === 'read') {
            return true;
        }
        return false;
    }
});
```

The advanced path should stay in the configuration object too. It should not require
users to switch to a second primary fluent API:

```ts
const read = testDouble<(path: string) => Promise<string>>({
    rules: [
        rule.onCall(0).resolves('first'),
        rule.onCall(1).resolves('second'),
        rule.when('/missing').rejects(new Error('not found'))
    ],
    fallback: rule.rejects(new Error('unexpected call'))
});
```

## Recommended Mental Model

The mental model should be:

1. create a callable or constructable double
2. give it call rules, construction rules, or an answer
3. inject it explicitly
4. assert on its recorded interactions

That is simpler than:

1. decide whether you need a spy, fake, or stub
2. decide whether to patch or inject
3. remember restore semantics
4. mix behavior programming with assertion APIs

## Type Safety

Type safety should be a primary design requirement.

That means:

- static factories on `testDouble` should preserve the full function or constructor signature
- `rule.when()` should type-check argument tuples against `Fn`
- `rule.returns()` should type-check against the return type of `Fn`
- `rule.resolves()` and `rule.rejects()` should work naturally for async function signatures
- `rule.throws()` and `rule.rejects()` should accept `unknown` thrown values and rejection reasons
- recorded calls should preserve the argument tuple type
- constructor signatures should preserve constructor argument tuples and instance types
- `rule.whenConstructedWith()` should type-check constructor argument tuples
- `rule.constructs()` should type-check against the constructed instance type
- the untyped default should be `unknown`, not `any`

The target shape is:

```ts
type UserLoader = (id: string, includeDeleted?: boolean) => Promise<User>;

const loadUser = testDouble<UserLoader>({
    rules: [ rule.when('42', true).resolves(user) ]
});
```

This should be easier to reason about than matcher-heavy APIs that gradually lose concrete types.

The untyped path is still legitimate for quick tests or gradual migration:

```ts
const writeLine = testDouble();
```

Typed signatures remain the preferred path when the function contract is part
of what the test cares about.

## `rule.when()` Versus Matchers

`rule.when()` is attractive if it stays concrete and typed.

Recommended direction:

- preserve partial-deep prefix matching for raw rule arguments
- require exact arity for rules containing explicit `matches(pattern)` wrappers
- use partial-deep argument matching for `*With` assertions
- use `*WithExactly` assertions for exact-deep argument matching
- use `*WithPrefix` assertions when arity should be wider than the expected prefix
- accept explicit typed `ts-pattern` wrappers in rules and doubles argument assertions
- do not make the whole API depend on broad matcher DSLs from day one

That suggests:

- exact `rule.when("x", 1).returns("y")`
- `scope.assert(doubleUsage.calledWith, save, [ { id: "42" } ])`
- `scope.assert(doubleUsage.calledWithExactly, save, [ { id: "42", name: "Ada" } ])`
- `scope.assert(doubleUsage.calledWithPrefix, publish, [ "user.saved" ])`
- `rule.when(matches(P.string), matches(P.number)).returns("y")`

Only wrapped argument positions use `ts-pattern`; raw inputs retain existing
comparison semantics. `matches` and `ArgumentMatcher` belong to the doubles
package and are re-exported by the default test facade. Pattern builders remain
upstream imports. Typed rules validate pattern compatibility; assertion references
retain their existing input types. Predicate failures follow ordinary invocation
error recording and foreign assertion failure handling. Selections do not change
callback arguments.

## Relationship To Assertions

`@overkill-dev/doubles` should create and track doubles.

The engine-owned assertion context should remain responsible for recording,
counting, gating, and formatting assertion results. The doubles package can
contribute doubles-specific composite assertion references through
`doubleUsage`, such as:

- call count
- call arguments
- constructor invocation mode
- construction arguments
- ordering where that is actually relevant

That separation keeps the assertion context owned by the engine without making
users register assertion methods globally. The doubles package still exposes
rich introspection data directly; `doubleUsage` provides a nicer assertion
vocabulary on top.

One useful pattern is an imported composite assertion reference:

```ts
import { doubleUsage } from '@overkill-dev/doubles';
```

That gives tests a flatter, domain-level assertion:

```ts
scope.assert(doubleUsage.interactedOnceWith, saveUser, [ { id: '42' } ]);
```

while still reporting the underlying call-count and call-argument failures as
grouped child diagnostics.

Cross-double order assertions need shared chronology without process-global
state. The doubles package should keep chronology inside an internal
double-creation scope. The public package entry point materializes one default
scope for `testDouble`. Tests for the doubles package can create a fresh scope
internally to keep order assertions deterministic. Public `reset()` clears a
double's visible history and double-owned sequence state, but it does not reset
the hidden cross-double chronology.

`doubleUsage` focuses on observable interaction with collaborators. It does
not include returned-value, thrown-value, or constructed-instance assertion
references. Direct history remains available on doubles for tests that need
to inspect those records.

## Relationship To Resources

`@overkill-dev/doubles` should work by explicit injection, so it should compose naturally with `@overkill-dev/resources`.

Examples:

- a resource can provide a double-backed client
- a test macro can accept doubles as parameters
- runtime factories can wire doubles into constructed systems

This is a better fit for Overkill than APIs that replace methods on already-created objects.

## Relationship To Capability Handles

The boundary between `@overkill-dev/doubles` and capability handles,
when to reach for which, how they compose, why both refuse module-graph
patching, is documented in
[Capability Handles § `@overkill-dev/doubles`](./capability-handles.md#overkill-devdoubles).

Short version: handles model multi-method effect interfaces from a
standard list; `testDouble()` models single-function doubles for
domain-specific collaborators. They compose; a handle's method can be a
`testDouble()`.

## Current Recommendation

Recommended direction:

- package name: `@overkill-dev/doubles`
- primary abstraction: `testDouble()`
- assertion namespace: `doubleUsage`
- primary API shape: configuration object plus call and construction rule composition
- strong direct introspection on each instance, such as `interactionCount`, `callCount`, `constructionCount`, `firstInteraction`, `firstCall`, `firstConstruction`, and typed interaction/result records
- advanced escape hatch: `answer(call)` configuration field or `rule.calls(fn)`
- constructor behavior: `.constructs(instance)`, `rule.constructs(instance)`, and `rule.whenConstructedWith(...)`
- no returned-value, thrown-value, or constructed-instance assertion references
- common-case sugar: static fixed-behavior factories on `testDouble`
    (`testDouble.returns`, `testDouble.constructs`, `testDouble.resolves`,
    `testDouble.rejects`, `testDouble.throws`); `rule.returns`,
    `rule.constructs`, `rule.resolves`, `rule.rejects`, `rule.throws`,
    `rule.sequence` for advanced rules
- advanced-path behavior still configured through `rules`, `fallback`, and `answer` on the configuration object, with rules built via the `rule.*` namespace
- no object-method replacement API in the first-party concept
- no module replacement API in the first-party concept

Object patching is outside the first-party doubles model. If someone wants
it, it belongs in a separate extension package rather than in
`@overkill-dev/doubles`.
