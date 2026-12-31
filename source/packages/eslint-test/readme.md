# @overkill-dev/eslint-test

Test ESLint rules and configurations through ESLint's own execution APIs.

`defineRuleTests` provides rule examples and generated properties.
`defineConfigTests` provides independent `.checks()`, `.fixtures()`, and
`.properties()` suite factories. Profiles own execution policy and resources.

```ts
import { defineRuleTests } from '@overkill-dev/eslint-test';
import rule from './no-foo.ts';

export const ruleTests = defineRuleTests({
    name: 'no-foo',
    rule,
    configs: { modern: { languageOptions: { ecmaVersion: 'latest' } } },
    valid: [ 'bar()' ],
    invalid: [ { code: 'foo()', errors: [ { messageId: 'unexpectedFoo' } ] } ]
});
```

Export `ruleTests.examples()` as `testNode` in a microtest module. Export
`ruleTests.properties()` in a separate property-profile module. Both methods
construct fresh ordinary Overkill trees; calling one does not register the other.

Share `configs` as an imported object across rules. Cases use all named configs
by default. `defaultConfigs` narrows the suite default. A case can override it
with `configs: ['modern']`, `configs: 'all'`, or `configs: 'base'` to run once
without a named overlay. With an empty map, cases use base configuration.
ESLint merges base, named, and per-case configurations in that order using its
flat configuration semantics.

Exact examples check diagnostic, fix, and suggestion expectations through
ESLint's in-memory `Linter` API. Failure formatting needs no filesystem access. Hooks,
exclusive cases, skips, and dependency constraints are rejected. Compose ordinary
Overkill nodes to express execution policy.

Properties automatically generate source and schema-valid rule options. Original
examples retain their expectations; generated inputs check crashes, fixed syntax,
and suggestion syntax. They do not infer correct diagnostic classifications.
Property profiles own budgets, seeds, shrinking, and reproduction.

`generation` accepts `syntax: 'javascript' | 'typescript'`, `filename`, and
`convergence: { kind: 'disabled' }` or `{ kind: 'bounded', maxPasses: 10 }`.
TypeScript generation requires the managed TypeScript parser. Put `generation`
on a named configuration to select its dialect and filename independently. An explicit
`generation.input` Overkill generator replaces automatic input production.

Automatic source generation covers variable declarations, functions, classes,
objects, control flow, expressions, arrays, and TypeScript interfaces, aliases,
enums and annotations. Syntax models shrink before printing; parser validation
preserves valid syntax throughout shrinking. Schema generation supports
primitives, enums, tuples, arrays, objects, unions and local references. External
references, pattern properties, dependencies and unknown keywords require an
override. Additional constraints use bounded generation and ESLint option validation. Generation
errors fail construction; bounded search exhaustion remains inconclusive.

Rule tests use ESLint's default JavaScript parser unless you choose the managed
TypeScript parser.

```ts
import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import rule from './no-foo.ts';

const ruleTests = await defineTypeScriptRuleTests({
    name: 'no-foo',
    rule,
    configs: {},
    languageOptions: {
        parser: 'typescript',
        parserOptions: { cwd: import.meta.dirname, project: 'syntax' }
    },
    valid: [ { code: 'const bar: number = 1;', filename: 'example.ts' } ],
    invalid: []
});

export const testNode = ruleTests.examples();
```

Set `languageOptions` on the definition, a named config, or a case. For rules
that use type information, set `parserOptions.project` to `{ configPath, files }`.
Supply the TSConfig and dependency sources as strings keyed by path. Use case
filenames relative to the project root and include them in the virtual TSConfig.
The parser uses a seeded, in-process TypeScript 7 WASM compiler. It reuses the
`typescript-eslint` converter, node maps, and rule services. Typed rules can query
`context.sourceCode.parserServices`. The exported `TypeScriptRuleServices` type
also exposes the native program as `compilerProgram`. Await the definition during
collection before exporting the test node. Classic TypeScript loads
during collection because the converter uses its AST utilities. Supervised
Microtests need a runner that grants the classic TypeScript startup probe.
Configuration tests use the parsers in the authored ESLint config.

A dedicated property profile keeps the generated modules separate from examples.
Program generation costs more traversal work than scalar generators. This preset
bounds edge exploration and reserves enough work for 100 generated trials:

```ts
profiles: {
    ruleProperties: {
        testFamily: 'property',
        timeouts: { collectionMilliseconds: 10000, softMilliseconds: 10000, hardMilliseconds: 15000 },
        files: { include: ['test/**/*.rule-property.test.ts'] },
        property: {
            newTrials: 100,
            maxAutomaticEdges: 8,
            maxExhaustiveValues: 0,
            maxWork: 100000,
            maxShrinkWork: 10000
        }
    }
}
```

Exhaustive exploration is disabled here because program and option spaces are
large. Budgets remain ordinary profile policy; the adapter does not override
profile limits. An exhausted budget produces inconclusive, never a passing law.

## Configuration tests

```ts
import { defineConfigTests } from '@overkill-dev/eslint-test';
import { config } from './config.ts';

export const configTests = defineConfigTests({
    name: 'project policy',
    configs: { base: config },
    project: { kind: 'virtual', files: {} },
    inventories: [],
    files: [ {
        title: 'JavaScript policy',
        configs: [ 'base' ],
        filename: 'source/example.js',
        expect: {
            kind: 'included',
            rules: { 'no-debugger': 'error', 'no-alert': null },
            ruleMatch: 'subset',
            languageOptions: {},
            settings: {}
        }
    } ],
    fixtures: [ {
        title: 'reject debugging',
        configs: 'all',
        source: { kind: 'inline', filename: 'source/example.js', code: 'debugger;' },
        expect: {
            kind: 'lint',
            diagnostics: { kind: 'rule-ids', rules: 'all', expected: [ 'no-debugger' ] }
        }
    } ],
    generation: []
});
```

Export suite factories from separate test modules to select profiles independently.
Checks and fixtures run in memory, so a microtest profile is enough. Named
configurations are flat config arrays. ESLint owns matching, validation, merging,
and autofixing. Ambient config discovery is disabled.

Inventories declare `title`, `configs`, `target`, `catalog`, `completeness`,
`deprecated`, and `exclusions`. Targets are `{ kind: 'declared' }` or
`{ kind: 'effective', filename }`. Declared inventories inspect explicit entries
across blocks; effective inventories respect matching and ignores. Off counts as
configured. `completeness: 'all' | 'known-only'` controls missing active rules;
`deprecated: 'allow' | 'absent' | 'off'` controls deprecated entries. Exclusions
require `{ ruleId, reason }`. Unknown rules in catalog namespaces fail separately.
Catalogs are `{ kind: 'plugin', namespace, rules }`, using the registered alias,
or `{ kind: 'rules', rules: [{ ruleId, deprecated }] }`. Core catalogs are caller
supplied; for example, derive active names from `@eslint/js`.

File checks expect `{ kind: 'ignored' }` or an included expectation as above.
Severity aliases normalize, `null` requires absence, and `ruleMatch: 'exact'`
checks all configured names. Language options and settings are partial
expectations; a supplied parser is compared by identity.

Fixture sources are inline or `{ kind: 'file', filename }`. Diagnostic expectations
are `clean`, `rule-ids`, or `messages`. Message expectations are ordered partial
diagnostics, with optional string or regular-expression messages. Rule selection
is explicit. Fatal parsing errors cannot be hidden by filtering; deliberate
failures use `{ kind: 'parse-failure', message }`. Unexpected ignored files fail.

`expect: { kind: 'fix', diagnostics, output }` checks native autofix output;
output is `{ kind: 'text', text }` or `{ kind: 'file', filename }`.
`expect: { kind: 'custom', check(observation, scope) }` supports ordinary assertions
and existing Overkill snapshots. Return the callback's assertion result, as in a
normal test body. Observations contain original and fixed
diagnostics, code, output, and a relative filename. The project root in diagnostic
text normalizes to `<project>`.

## Projects

A virtual project declares relative file paths and contents:
`{ kind: 'virtual', files: { 'source/example.js': 'debugger;' } }`. Nothing is
written to disk. Files cannot escape the project or declare `node_modules`.

Type-aware configurations need a project from `loadTypeScriptProject`. Await it
during collection:

```ts
import { defineConfigTests, loadTypeScriptProject } from '@overkill-dev/eslint-test';
import { config } from './config.ts';

const project = await loadTypeScriptProject({
    root: import.meta.dirname,
    files: [ 'tsconfig.json', 'source/api.ts' ],
    packages: [ '@types/node' ],
    virtualFiles: { 'source/example.ts': 'export const answer = 42;' }
});

export const configTests = defineConfigTests({
    name: 'typed policy',
    configs: { base: config },
    project,
    inventories: [],
    files: [],
    fixtures: [],
    generation: [ {
        title: 'typed source',
        configs: 'all',
        project,
        generator: { kind: 'syntax', syntax: 'typescript', filename: 'source/example.ts' }
    } ]
});
```

- `root` is the real, absolute project directory, so a config can keep
    `tsconfigRootDir: import.meta.dirname`.
- `files` are read from disk. Name each file exactly, without globs. A file that
    is not named does not exist for the tests.
- `packages` provide types. Their declarations, dependencies, and installed peers
    are read too.
- `virtualFiles` add or replace files.

Missing files, missing packages, and invalid TSConfig files fail while loading.

`parserOptions.projectService` and `parserOptions.project` both work, also for
parsers that nest `@typescript-eslint/parser`, such as `vue-eslint-parser`. Prefer
`projectService`: loading prepares it, so the first trial is fast. `project`
accepts `true` or exact file names, not globs.

Two setups do not work in memory. Use an integration test that calls ESLint
directly for them:

- Rules that read the disk or load modules while linting, such as some import rules.
- Type-aware `astro-eslint-parser` configs. That parser always builds its own
    TypeScript program from disk. Astro configs without type information work.

## Generated config properties

Generation targets declare `title`, `configs`, `project`, and `generator`.
Built-in generation uses
`{ kind: 'syntax', syntax: 'javascript' | 'typescript', filename }`.
Custom generation uses `{ kind: 'custom', input }`, where an Overkill generator
returns `{ filename, code, files }`; `files` contains generated companion files.
Every trial sees the project's files plus its own, and nothing from other trials.

Defaults are crash freedom, autofix syntax safety, and suggestion syntax safety.
Explicit `contracts` replace the defaults:

```ts
contracts: [
    { kind: 'crash-freedom' },
    { kind: 'fix-syntax' },
    { kind: 'suggestion-syntax' },
    { kind: 'fix-stability', maxRounds: 2 },
    { kind: 'repeatability' }
];
```

Fix stability counts complete native autofix runs. Repeatability compares
diagnostics and output of two runs; imported plugin module state is shared. Syntax
safety retains the configured language and processors with rules disabled. These
contracts do not establish semantic equivalence.

Each contract is a separate property case. Applicable fixtures seed properties
without transferring diagnostic expectations. Generators drop source that the
configured parser rejects. Configuration and rule exceptions fail instead of
becoming rejected candidates. Profiles own trial and shrink budgets. Replays store
relative inputs and fixture identities, never absolute paths.

Export config properties into a dedicated property-profile module. They need no
file access after collection. Linting costs more than the property defaults
assume, and loading a TypeScript project takes a moment, so raise the timeouts:

```ts
profiles: {
    configLaws: {
        testFamily: 'property',
        files: { include: [ 'test/config-laws.test.ts' ] },
        property: {
            newTrials: 50,
            maxAutomaticEdges: 8,
            maxExhaustiveValues: 0,
            maxWork: 100_000,
            maxShrinkWork: 10_000
        },
        timeouts: { collectionMilliseconds: 10_000, softMilliseconds: 20_000, hardMilliseconds: 25_000 }
    }
}
```

Confirmed failures retain ordinary property witnesses for
`overkill replay-witness`.
