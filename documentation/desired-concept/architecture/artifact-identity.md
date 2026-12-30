# Artifact Identity

## Purpose

This document defines how Overkill should think about stable identities for
tests, cases, runtimes, workloads, and the artifacts associated with
them. Identity is the single most cross-cutting concept in the architecture:
selection, baselines, failure artifacts, reproducibility, benchmark
policies, reporter output, and retries all consume it.

## Position

Stable identity is not a string-formatting concern. It is a typed structured
value derived from declared parts. Reporters, baseline systems, and IDE
integrations consume the structure directly; path representations are
_derived_ from the identity, not the other way around.

## Browser Placement And Measurement Identity

Resolved runtime identity distinguishes the authored body target and the selected
browser environment. Browser-executed and host-driven cases cannot collide in
execution buckets, assignment validation, artifacts, or reproduction merely
because they share a file and title. Record placement once through the existing
runtime/work identity rather than adding a second browser case hierarchy.

`RuntimeId.bodyTarget` records it. `null` means that the runtime uses no browser
and the body runs on the host. `host` means that the body runs on the host and
drives a browser. `null` and `host` produce the same identity key; only
`browser-document` changes the key. Records written before the field existed are
read as `null`.

Benchmark comparison also retains measured target scope, collector/algorithm,
endpoints, reset/cache policy, and instrumentation. Body placement does not
establish metric equivalence. Concrete session/document/process IDs and varying
availability/completeness are run evidence, not stable baseline keys. Switching
body placement does not silently approve comparison; the comparison contract
must establish compatible semantics and selected runtime identity.

## Identity Layers

Overkill distinguishes:

- **engine identity** — the minimal stable identity known to
    `@overkill-dev/engine`, independent of files or any specific authoring DSL
- **authoring identity** — the richer identity derived by a DSL or package
    such as `@overkill-dev/test`
- **case identity** - the concrete logical case after parameterization
    and macro instantiation
- **work identity** - the schedulable case after runtime and workload
    expansion
- **work-unit identity** - the placement unit used for worker assignment
    and sharding
- **runtime identities** - the resolved runtime targets (browser variant,
    OS, Node version, configuration profile)
- **workload identity** - for benchmarks, the resolved workload
    parameters
- **attempt identity** - for retries (integration profiles only), the
    attempt number
- **artifact identity** - derived from the above, with a subtype tag
    naming the artifact kind

## Engine Versus DSL Identity

`@overkill-dev/engine` is API-only. It should not assume test files, modules,
suite trees, or any one registration style.

That means engine identity must stay generic. A higher-level package such as
`@overkill-dev/test` may then derive richer identities from:

- file/module origin
- explicit suite titles
- test titles
- parameterization keys
- runtime metadata
- workload metadata

`CaseId` stays logical. Runtime, workload, and family-variant dimensions belong
to `WorkId`, so the same source case can run in many executable variants without
changing its logical test identity. Family variants are defined by the public
[family contract](./test-families.md#backend-preparation); compiler versions do
not require a TypeScript-specific identity union. Work units and case artifacts
retain the same variant to prevent cross-compiler collisions. Shared run artifacts
use a null variant unless explicitly scoped to one compiler variant.

So the rest of this document should be read primarily as the **default
identity derivation for `@overkill-dev/test` and related first-party tooling**,
not as a hard requirement baked into `@overkill-dev/engine`.

## Concrete Type Sketch

```ts
type TestId = {
    readonly file: string | null; // canonical source file path, repository-relative; null when unknown to engine
    readonly suite: ReadonlyArray<string>; // ordered visible suite titles, top-level suite to leaf
    readonly title: string; // test title within its parent
};

type CaseId = TestId & {
    readonly params: string | null; // canonical case key for parameterized tests
};

type BodyTarget = 'browser-document' | 'host';

type RuntimeId = {
    readonly bodyTarget: BodyTarget | null; // null: the runtime states no requirement
    readonly name: string; // 'chromium', 'node', 'deterministic-api', etc.
    readonly dimensions: Readonly<Record<string, string>>; // os=linux, node=26, ...
    readonly scenarios: Readonly<Record<string, string>>; // api=payments-500, database=empty, ...
    readonly variantId: string | null;
};

type WorkloadId = {
    readonly name: string; // 'small', 'medium', 'large', 'real-world-1'
    readonly params: Readonly<Record<string, string>>;
};

type WorkId = {
    readonly case: CaseId;
    readonly runtimes: readonly RuntimeId[];
    readonly workload: WorkloadId | null;
    readonly familyVariant: {
        readonly family: TestFamilyId;
        readonly key: string;
    } | null;
};

type WorkUnitId = {
    readonly mode: 'file' | 'case' | 'group';
    readonly key: string;
    readonly runtimes: readonly RuntimeId[];
    readonly workload: WorkloadId | null;
    readonly familyVariant: WorkId['familyVariant'];
};

type AttemptId = { readonly index: number; }; // 0-indexed

type ArtifactScope =
    { readonly kind: 'run'; } |
    {
        readonly kind: 'case';
        readonly case: CaseId;
    };

type ArtifactSubtype =
    'content-snapshot' |
    'visual-snapshot' |
    'terminal-snapshot' |
    'performance-baseline' |
    'witness' |
    'log-capture' |
    'coverage' |
    'trace' |
    'worker-crash' |
    'process-exhaustion';

type ArtifactId =
    {
        readonly familyVariant: WorkId['familyVariant'];
        readonly runtimes: readonly RuntimeId[];
        readonly workload: WorkloadId | null;
        readonly subtype: ArtifactSubtype;
    } &
    (
        { readonly scope: { readonly kind: 'run'; }; readonly attempt: null; } |
        { readonly scope: Extract<ArtifactScope, { readonly kind: 'case'; }>; readonly attempt: AttemptId; }
    );
```

These are values. They are compared structurally. They are serialised to
disk paths only as a derivation, never the canonical form.

`AttemptId` is zero-based within one logical `WorkId`. It is distinct from
placement-attempt identity used by hedging. Late async errors retain their
originating attempt in diagnostic evidence; they cannot be attributed to a
later attempt of the same work item.

## Path Derivation

Case-scoped artifacts use a deterministic path derivation rule that is
reversible enough to support stale-baseline detection:

```text
<file-without-extension>__<suite-path>__<name>__<params?>__<runtime?>__<workload?>__<attempt?>.<subtype>.<ext>
```

with:

- `__` as the separator (chosen to be unambiguous in filenames)
- names URL-encoded for filesystem safety
- missing optional parts collapsed (no trailing `__`)
- subtype-specific extension (`.snap.json`, `.png`, `.benchmark.json`,
    `.witness.json`, `.log`)

Example:

```text
source/users.test__crud__deletes-user__role=admin__node__os=linux__node=26__attempt=1.witness.json
```

Different baseline subtypes can override the derivation if their tooling
expects a particular layout (Vitest snapshots, Playwright screenshots),
but the canonical identity remains the structured value.

Run-scoped artifacts omit case identity and use a run-owned namespace:

```text
run__<runtime?>__<workload?>__<attempt?>.<subtype>.<ext>
```

Run-scoped captured output covers process output observed before collection
has selected a case, after all cases have completed, or while the runner cannot
attribute output to a specific case.

Coverage is also run-scoped. Its artifact points to the run-owned raw data,
generated reports, completeness, and aggregate line, function, and branch
metrics.

## Canonicalisation Rules

To make identity stable across machines and runs:

- **file paths** are repository-relative (relative to the resolved project
    root for the run; see Resolved Identity Rules) and use forward
    slashes regardless of OS
- **suite paths** are ordered arrays; identity is structural, not
    string-joined
- **names** are taken verbatim from the source (no automatic
    transformation), but disallow control characters
- **params** are canonicalised by sorting object keys, then JSON-stringifying
    with stable ordering; arrays preserve order
- **runtime names** are taken from the runtime factory's declared name,
    not derived from process state
- **runtime dimensions** are sorted by key before path derivation and
    serialization
- **workload names** are taken from the workload definition, not from
    fixture state

Authored benchmark workload parameters are immutable JSON records.
`WorkloadId.params` retains its string-record shape: each top-level parameter
value is encoded as canonical JSON with sorted object keys, preserved array
order, and canonical Unicode normalization. A number `5` therefore encodes as
`5`, while a string `"5"` encodes as `"5"` with its JSON quotes. Canonical key
collisions and lossy inputs are definition errors. Workload names must be
unique within their logical case, including normalization equivalents.

Executable workload variants retain immutable original parameter snapshots
separately from `WorkloadId.params`. Resource parsers receive these original
values, including Unicode spelling, rather than decoded canonical identity.
Executors reject snapshots that changed after collection. Workload-dependent
resource acquisition keys include the full workload identity, and dependency
keys carry that distinction into consumers. Equal canonical workload identities
with unequal original inputs cannot share one resource boundary.

A change in canonicalisation rules is a baseline-breaking change and
requires a migration; the rules should be considered stable.

## Why This Matters

Without stable identities, Overkill cannot do these cleanly:

- stale-baseline detection (which baselines no longer correspond to
    collected tests)
- deterministic randomization replay (per-test seed derivation needs a
    stable key)
- benchmark budget lookup (a budget belongs to a workload + runtime, not a
    file path)
- multi-runtime reporting (the same logical test runs in many
    runtimes)
- failure artifact naming (witnesses, traces, captures)
- IDE jump-to-test from a CI log
- selection by structured filter
- sharding partitions (advanced sharding hashes `WorkUnitId`)

## Identity Across Renames

Renames and moves are common: file renames, folder renames, suite-title
renames, test-case renames, parameter-key changes.

Recommended behavior:

- old artifacts become stale rather than being silently reused

The important point is that the system should make stale state visible rather
than trying to be clever about rename inference.

## Identity And Retries

Retries (integration profiles only — [Failure Artifacts](../authoring/failure-artifacts.md) covers the
attribution rules) introduce attempt identity. The first attempt has
`attempt: { index: 0 }`; subsequent attempts increment. Reporters can
choose to display only the final attempt or all of them; the engine
preserves all.

Artifact identity preserves the attempt so that "first failure" and
"final outcome" artifacts can coexist:

- `__attempt=0.log` — captured output of the first attempt
- `__attempt=1.log` — captured output of the retry
- `__final.log` — symlink or pointer to the canonical final attempt

## Identity And Sharding

Sharding partitions the executable work set by hashing `WorkUnitId`. The
hash contract is `xxh3-64-canonical-json-v1`: canonical JSON of
the structured `WorkUnitId` identity projection, string values normalized to NFC,
object keys sorted, then xxh3-64 with seed `0`. The projection omits
`familyVariant` when null, preserving existing unexpanded identity keys and shard
assignments. A non-null variant contributes its family and key. The same neutral
field omission applies to work and artifact identity keys. Two shards never share a work unit; the
union covers everything. Reproducibility across CI machines depends on this
stability.
Case-scoped artifact identity therefore remains work-unit-stable.
Run-scoped artifacts belong to the run record and are not assigned by case
hashing.

Shard partitioning is _not_ part of artifact identity itself. A test has
the same `CaseId`, `WorkId`, and artifact identity regardless of which shard
or worker ran it.

## Identity And Reproducibility

Repository-shared storage does not add checkout, branch, revision, or absolute
cwd to `CaseId`, `WorkId`, or baseline identity. Records retain originating
checkout and project identity separately. Matching logical work across checkouts
does not establish matching code or inputs. Artifact references inside the
shared store are store-relative; source locations remain repository-relative.
Inspection survives deletion of an originating worktree. See
[Shared Storage And Portable Evidence](./reproducibility.md#shared-storage-and-portable-evidence).

A run record includes the resolved set of identities. Replaying a run with
`overkill replay <run-id>` restores:

- the same selection
- the same seed (per-test seeds are derived from the run seed plus
    `WorkId`)
- the same work-unit identities and shard partition
- the same baseline lookup decisions
- the same workload parameters

This is the practical meaning of [Reproducibility](./reproducibility.md)'s "reproducible run
intent": the inputs to the plan are stable and the plan is replayable.

## Identity And IDE Integration

IDE plugins navigate from "a failure in CI" to "the source location" by
parsing structured identity plus origin metadata, not the rendered failure
message. In the default `@overkill-dev/test` mapping, identity carries `file`
and (via the suite path + name) enough structure for source-location lookup;
the IDE asks Overkill for the line number via the engine API rather than
re-parsing the file.

## Resolved Identity Rules

- Unicode normalisation uses canonical composed form before identity hashing
    and path derivation.
- Suite path is **explicit only**. Folders contribute to `file`, not to
    `suite`.
- In monorepos, `file` remains **repository-relative** to the resolved project
    root chosen for the run. There is no dedicated package/workspace field.
- If the runner cannot determine the project root unambiguously, it should
    fail rather than invent unstable identities.
- The engine does **not** define a tiny generic `origin` shape right now.
    Keep engine identity generic and let authoring packages attach origin
    metadata explicitly.

## Influences

- xUnit's class+method identity model
- Playwright's project + test + step identity
- Bazel's `//pkg:target` addressing
- QuickCheck/Hedgehog's witness format

## Sources

- [Playwright — Test reporter API (test ID)](https://playwright.dev/docs/api/class-testcase)
- [Vitest — `expect.toMatchFileSnapshot` and identity](https://vitest.dev/guide/snapshot.html)
