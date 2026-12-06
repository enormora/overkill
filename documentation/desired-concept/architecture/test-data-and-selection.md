# Test Data And Selection

## Purpose

This document defines the data Overkill attaches to tests beyond their
executable body, and how users select subsets of a run without inline
`.only`.

## Position

Overkill uses separate data channels instead of a single broad metadata bag:

- **Annotations**: user-authored labels for selection and reporting.
- **Controls**: user-authored execution knobs.
- **Facts**: runner-collected or engine-assigned information about a run.
- **Observed results**: data produced by execution.
- **Requirements**: future declarations for required environment or
    capabilities.

Annotations and controls are authored on roots, suites, tables, and tests.
Facts are not authored. Observed results are not inputs. Requirements are not
part of the current public API.

## Annotations

Annotations are descriptive authoring data. They do not directly change
execution behavior.

```ts
type TestAnnotationsInput = {
    readonly ownership?: readonly string[];
    readonly tags?: readonly string[];
};

type TestAnnotations = {
    readonly ownership: readonly string[];
    readonly tags: readonly string[];
};
```

Annotations cascade from root to suite, table, and case. Set-valued fields
merge by union while preserving parent-first order.

## Controls

Controls are authored execution knobs.

```ts
type TestControlsInput = {
    readonly capture?: 'buffered' | 'live';
    readonly timeoutMilliseconds?: number;
};

type TestControls = {
    readonly capture: 'buffered' | 'live' | null;
    readonly timeoutMilliseconds: number | null;
};
```

Controls cascade from root to suite, table, and case. A child value replaces
the inherited value.

`capture` is only valid for capture-capable test families. Microtest profiles
reject authored capture controls and live run capture. When exactly one
capture-capable case is active in a supervised run, the case control may switch
that case from buffered run capture to live capture.

`timeoutMilliseconds` may only shorten the selected profile's soft timeout.
It must be a positive safe integer no greater than the profile soft timeout.

## Test Family

Test family is not an annotation or a control. A run profile binds one executable
family definition for the whole run; direct engine callers supply the same
definition explicitly. Mixed-family runs are invalid. Optional packages supply
imported definitions, while built-in strings resolve to supplied implementations.
See [Executable Test Families](./test-families.md).

The selected profile is the authority for family-specific policy: microtest
capability restrictions, capture support, runtime/resource attachment, and
process model validation. Root authoring helpers should not force authors to
choose a family-specific import path. When a higher-layer package needs an
internal family marker, that marker is engine-owned and exists only to let
planning reject incompatible cases before execution. It is not serialized as
authored test data. The serialized run fact contains the stable family
identifier, not the executable definition:

```ts
facts.execution.testFamily;
```

Low-level engine nodes are family-neutral unless a higher-layer authoring
adapter stamps them.

## Excluded Authored Fields

These fields are not part of authored test data:

- `kind`: family belongs to the internal family marker and run execution facts.
- `extra`: an open-ended field makes first-party data boundaries vague.
- `priority`: has no scheduling or reporting meaning.
- `debug`: belongs to run/debug intent.
- `stability`: is derived from persisted run history.
- `baselines`, `capabilities`, `runtimes`: belong to requirements or observed results.

## Observed Results

Observed results are execution outputs. `RunResult` is the current observation
surface.

Artifacts are durable or attached observed results:

- captured output
- failure artifacts
- snapshots or baseline evidence
- future debugger traces

Artifacts remain a named concept because reporters and CI need durable,
addressable outputs. They are part of observed results, not authored test data.

## Selection

Selection belongs to orchestration. Filters apply during run planning, before
execution starts.

Filterable dimensions:

- case id through the programmatic API
- file path
- title
- suite path
- params
- resolved workload name
- tag
- owner
- public runtime key
- runtime matrix variant id
- runtime dimension
- runner-visible runtime scenario slot and selected value

Test family is not a filter dimension because the selected profile already
binds one family. Stability is not a current filter dimension.

## Filter Expression Grammar

The programmatic filter tree is canonical. The CLI grammar lowers to the same
tree.

```text
expr      := term ( ' ' term )*
term      := dimension '=' value
          |  dimension '~' text
          |  dimension ':' glob
          |  '!' term
          |  '(' expr ')'
          |  expr '|' expr
value     := identifier | quoted-string
dimension := 'tag' | 'owner' | 'file' | 'title' | 'suite' | 'params' | 'workload'
```

Workload selection uses the existing grammar: `--filter 'workload=small'`,
`workload~small`, and `workload:s*` match resolved workload names. Matching
uses the same case-insensitive rules as other string filter fields. Cases
without a workload do not match positive workload filters. Programmatic
`workload(name)` from `@overkill-dev/run/filters` is equivalent to
`equals('workload', name)`; `caseId(id)` selects every workload of that logical
case. No dedicated workload flag is introduced.

Runtime selection may also be expressed through dedicated CLI sugar instead of
the general filter grammar:

```sh
overkill run --runtime browser
overkill run --runtime browser:chromium
overkill run --runtime browser.engine=chromium
```

Repeated `--runtime` flags combine with AND and lower to the same run
selection model as programmatic runtime filters.

Examples:

```text
--filter 'tag=fast !tag=flaky'
--filter 'file:source/auth/* tag=critical'
--filter 'title~"should "'
```

Rules:

- space is AND
- `|` is OR
- `!` negates one term
- parentheses group
- glob (`:`) supports `*`, `**`, and `?`
- contains (`~`) is case-insensitive
- quoted values may use single or double quotes after shell parsing

Exact `CaseId` selection is API-only because `CaseId` is structured runner
data, not a user-facing CLI string.

## Local Iteration Workflow

The replacement for `.only`:

- `--title 'login'` runs tests whose title contains the text
- `--file source/auth/login.test.ts` runs only that file
- `--filter 'tag=fast'` runs matching annotations
- `--last-failed` selects failed cases or exact family variants from compact history and persists this run
- `--watch` reruns the selected suite on file change

None of these modify test source.

## Derived Data And Reasoned Skips

`skippedTest(reason, ...)` is an all-family helper for environment
or capability conditions that are known during authoring or collection. It is
different from `.skip`: it records a planned, reasoned skipped case instead of
silently removing executable work from the plan.

Historical flakiness should be derived from compact history. Baseline
usage should come from runtime observations or baseline APIs. Capability and
runtime needs belong to requirements.

## Sources

- [Pytest - markers](https://docs.pytest.org/en/stable/how-to/mark.html)
- [JUnit5 - Tags and Filtering](https://junit.org/junit5/docs/current/user-guide/#writing-tests-tagging-and-filtering)
- [Bazel - `tags` attribute](https://bazel.build/reference/be/common-definitions#common-attributes-tests)
- [Playwright - projects and grep](https://playwright.dev/docs/test-projects)
