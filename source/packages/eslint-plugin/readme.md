# Overkill ESLint plugin

Enable Overkill's authoring rules in ESLint flat config.

```js
import { overkillPlugin } from '@overkill-dev/eslint-plugin';

export default [ {
    plugins: { overkill: overkillPlugin },
    rules: { 'overkill/no-scope-escape': 'error' }
} ];
```

`no-scope-escape` keeps the injected scope, assertion and requirement facades,
and planning method within their owning test or property trial. Pass application
data or individual resource handles to ordinary functions. Use local aliases for
direct assertions and custom assertion references for reusable checks.

Canonical imports work with syntax-only linting, including the authoring
functions exported by `@overkill-dev/bench`. Configure TypeScript parser
services for authoring APIs imported through custom facades. A diagnostic
requires a proven Overkill origin. A closure passed to an opaque function
requires additional evidence that it escapes.

The rules also follow the sample scope into the callbacks of `relation`,
`differential`, `model`, `modelScenario`, and `linearizability`.

Enable `overkill/no-single-use-trivial-assertion` to flag local assertion
references that forward a built-in check and are used once. For example, a local
`defineCompositeAssertion` whose body is `(check, response) => check.equal(response.status, 200)`
can use `scope.assert.equal(response.status, 200)` directly.

The rule counts source uses through local aliases. A use in a table callback
counts once. Exported references, opaque transfers, narrowing, groups of
multiple checks, and custom diagnostics are preserved.

Enable `overkill/no-self-comparison` to catch equality checks that use the same
value for both operands. For example, `scope.assert.equal(result, result)` and
`scope.assert.equal(result, alias)` are reported when `alias` is a proven copy
of `result`. This also covers proven local data properties and composite check
builders. Repeated reads such as `scope.assert.equal(response.status, response.status)`
are allowed when the rule cannot establish that `status` is a stable data property.

Enable `overkill/no-constant-actual-assert` to catch likely operand reversals
such as `scope.assert.equal(200, response.status)`. The rule reports a fixed
actual operand when it cannot establish a fixed expected operand. Fixed inputs
include literals, fresh literal data, and locally resolvable scalar constants.
Imported values and named objects are uncertain. The diagnostic asks you to
check operand order and offers no automatic rewrite.

Enable `overkill/prefer-semantic-assertions` to find boolean assertions with a
more informative built-in. For example, `assert.true(typeof status === 'string')`
can use `assert.string(status)`, and `assert.true(statusCode === 200)` can use
`assert.equal(statusCode, 200)`. The rule also recognizes proven aliases and
composite check builders.

A diagnostic requires equivalent comparison semantics and operand evaluation
within one assertion. The rule uses local source evidence for operand values,
including immutable initializers, and assumes standard JavaScript built-ins.
Checks that depend on coercion, short-circuiting, or shared regex state stay as
written. Diagnostics name the built-in and leave edits to the author.

Enable `overkill/no-loose-assertions` for unit tests, where the inputs determine
the complete result. It reports checks that accept many different strings:

- `includes`, `startsWith`, `endsWith`, `match`, and `notMatch`
- a regular expression as `message` in `throws` and `rejects`
- `assert.true(text.startsWith('ready'))` and similar boolean checks

```js
import { overkillPlugin } from '@overkill-dev/eslint-plugin';

export default [ {
    files: [ 'source/**/*.test.js' ],
    ignores: [ 'source/integration-tests/**' ],
    plugins: { overkill: overkillPlugin },
    rules: { 'overkill/no-loose-assertions': 'error' }
} ];
```

Use `equal` or a string `message` to compare the complete value.
`partialDeepEqual`, `arrayContainsPartial`, and `membersPartialDeepEqual` are
allowed, and so is `assert.true(names.includes('first'))` for an array.
TypeScript parser services let the rule tell strings and arrays apart. Without
them, it reports `includes` in a boolean check only for a proven string.

Enable `overkill/no-setup-in-error-assertion` to move separate setup out of
`throws` and `rejects` callbacks. For example, with
`assert.throws(() => { const input = load(); return parse(input); }, matcher)`,
move `load()` before the assertion. A composed call such as
`() => parse(load())` is allowed, and so is storing the result of one call and
awaiting it later. The rule follows proven Overkill aliases and local callbacks,
and applies the same source policy to plain and async thunks.

Enable `overkill/no-duplicate-assertions` to flag repeated adjacent built-in
checks with stable operands and equivalent messages. It covers check statements,
comma sequences, and siblings of one explicit composite group. A getter, an
intervening operation, or a different diagnostic can make both checks meaningful.
The diagnostic points to the later check and leaves edits to the author.

Enable `overkill/no-conditional-assertions` to find checks that a passing test
can skip.

```ts
test('loads an account', (scope) => {
    const account = loadAccount();
    if (account !== undefined) {
        scope.assert.equal(account.status, 'active');
    }
    return scope.assert.collect();
});
```

Use `scope.require.defined(account)` and keep the check on the main path. For a
union, `scope.require.equal(result.status, 'failed')` narrows `result` by its
tag. A guard that throws works too, but it does not report the actual value.
The rule covers branches, short-circuits, `catch` blocks, and early returns. It
also covers calls to local functions that perform checks.

A loop needs a visible first iteration, such as `for...of` over a non-empty
array literal. For other collections, compare the mapped result with
`deepEqual` or put the loop in a custom assertion. `forEach` and similar
methods follow the same policy, and rejection handlers count as branches.
These methods are recognized by name. Other callbacks are assumed to run.
Custom assertion implementations may branch, as may the `create` and `run`
steps of a model. The rule does not follow checks inside methods of a stored
object, such as `checks.verify()`.

Enable `overkill/no-shared-mutable-test-state` to catch writes to shared state
from test bodies. For example, `const alias = shared; alias.count++` reports a
write to an object declared outside the case. The rule follows local aliases
and reports a write if a reaching branch supplies shared state. It recognizes
direct writes and standard mutators when their target can be resolved.

Create mutable state inside the case, or use a declared resource when the
state needs an explicit lifetime. For example, a case can update
`scope.resources.cache.count` when `cache` is an injected resource handle.

Enable `overkill/no-reexported-test-node` in a flat-config block that matches
the runner's test entries and excludes support files.

```js
import { overkillPlugin } from '@overkill-dev/eslint-plugin';

export default [ {
    files: [ 'tests/**/*.test.js' ],
    ignores: [ 'tests/support/**' ],
    plugins: { overkill: overkillPlugin },
    rules: { 'overkill/no-reexported-test-node': 'error' }
} ];
```

The rule reports entries that forward another module's `testNode` unchanged,
including through local aliases. Compose a local suite with the imported node
as a child to reuse it. TypeScript parser services also resolve renamed
exports through barrels and star exports.

Enable `overkill/consistent-run-if-main` in flat-config blocks matching the
runner's test entries. Choose `always` for files that should run with
`node file.ts` and `never` for files that should omit the helper.

```js
import { overkillPlugin } from '@overkill-dev/eslint-plugin';

export default [ {
    files: [ 'tests/**/*.test.ts' ],
    ignores: [ 'tests/support/**' ],
    plugins: { overkill: overkillPlugin },
    rules: { 'overkill/consistent-run-if-main': [ 'error', 'always' ] }
} ];
```

With `always`, use a module-level call such as
`await runIfMain(import.meta, testNode)`, optionally inside a module-level
`if (import.meta.main)`. With `never`, each proven invocation is reported.
Canonical imports from `@overkill-dev/run` and `@overkill-dev/test` work
without type information. Configure TypeScript parser services to recognize
calls through re-exports and custom facades.

Enable `overkill/prefer-table` to find adjacent sibling tests that differ only
in data and whose bodies can be shown to operate independently. The rule checks
inline children and unexported child arrays used once by their suite or engine
root. Shared state, opaque calls, and composed test nodes can keep cases separate.

Move the varying data into rows and keep the case names with `caseTitle`.

```ts
table({
    title: 'increments',
    cases: [
        { title: 'from one', input: 1, expected: 2 },
        { title: 'from two', input: 2, expected: 3 }
    ],
    caseTitle(row) {
        return row.title;
    },
    test(scope) {
        const { input, expected } = scope.parameters;
        scope.assert.equal(input + 1, expected);
        return scope.assert.collect();
    }
});
```

With a custom facade, use its `table` member to retain its configuration.
With the engine API, use `createTable` on the same engine and supply each
case's parameters and body explicitly. The diagnostic leaves the table title
and edits to the author because a table adds a segment to each case's path.
