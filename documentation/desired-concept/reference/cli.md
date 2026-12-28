# CLI Reference

This doc captures the current CLI surface and CLI runtime behavior.
The public `overkill` binary is shipped by `@overkill-dev/test`, the standard
user-facing distribution. Command semantics belong to `@overkill-dev/run`;
the binary wrapper parses argv and delegates typed command intent to that
package instead of defining a separate control surface.

This document enumerates Overkill's command-line interface: subcommands
and flags. It is a reading aid: the canonical behavior of each option
lives in the relevant domain doc and is linked here.

The CLI surface follows [Principles § One First-Party Path Per Layer](../decisions/principles.md#one-first-party-path-per-layer): per-run intent lives on the CLI, persistent project policy lives
in the configuration file ([Configuration](../architecture/configuration.md)),
and those two surfaces should not define the same policy.

This does **not** mean the CLI is the only programmatic path. The binary parser
should desugar to the same typed request objects that `@overkill-dev/run`
exposes.
There should be no meaningful "CLI-only flag" whose behavior cannot also be
requested through the public programmatic API.

The CLI may discover `overkill.config.ts` because it is the project-facing
entry point. Programmatic `@overkill-dev/run` calls do not auto-load config
files; callers either pass a `NormalizedConfig` value or explicitly call
`loadConfig(...)`.

## Distribution And Loading

`@overkill-dev/test` is the normal install package and the only first-party
package that declares `bin: overkill`. `@overkill-dev/run` exposes reusable
command implementation APIs for that binary and for custom orchestrators.

The binary parses argv, resolves the command name and shared `--config`, then
delegates to the selected `commandLineRunner` method from
`@overkill-dev/run/command-line`.
`commandLineRunner` is one fixed first-party command namespace with methods
for `runTests`, `listTests`, replay, history, help, baseline, benchmark, and
benchmark baseline commands. Config loading is common command-line infrastructure
for project commands; help bypasses it.

Installing a package does not add commands. There is no package-name scan,
implicit npm discovery, dynamic command registry, or plugin lifecycle in the
current concept.

## Subcommands

### Run And Replay

| Command                             | Purpose                                                      | Reference                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `overkill run [paths...]`           | Default ordinary test mode: discover, plan, and execute.     | [Runtime Behavior](../architecture/runtime-behavior.md)                                                                |
| `overkill list [paths...]`          | Print the resolved test plan without running it.             | [Tests As Values](../authoring/tests-as-values.md)                                                                     |
| `overkill replay <run-id>`          | Replay a recorded run from the project store.                | [Reproducibility § Replay](../architecture/reproducibility.md#replay)                                                  |
| `overkill merge-results <paths...>` | Merge completed shard run records into one aggregate result. | [Runtime Behavior § Sharding](../architecture/runtime-behavior.md#sharding)                                            |
| `overkill replay-witness <path>`    | Replay a single property/simulation failure from a witness.  | [Failure Artifacts § Witnesses And Replay Artifacts](../authoring/failure-artifacts.md#witnesses-and-replay-artifacts) |

Run replay from the intended current checkout or use `--config` to select its
project. The recorded checkout can be removed while store-owned evidence remains
available to `history show`.

`overkill replay` without a run id is interactive only. In a TTY it opens a
picker over replayable retained records, including interrupted records whose
`RunFacts` are complete. Outside a TTY it is an argument error and points the
user to `overkill history list`.

The picker lists newest records first and uses arrow keys and Enter, with an
explicit Cancel choice. `TERM=dumb` uses a numbered prompt instead. Cancellation,
Ctrl+C, and EOF exit successfully. The interactive path requires terminal input,
stdout, and stderr; picker output goes to stderr.

`overkill list` prints a plain plan tree: file, suite path, and case title,
with parameterized cases rendered as `case title [params]`. By default it lists
only executable planned cases. `--with-orphans` appends orphaned constructed
nodes under an `Orphans` section, or `(none)` when there are none.
`--with-locations` appends each known suite, case, and orphan definition
location as `(path:line:column)`, using paths relative to the current working
directory when possible.

With no path operands, `overkill run` and `overkill list` use the selected
profile's `files` policy. A profile may define top-level `include` and
`exclude`, or non-overlapping named `files.sets`. Explicit file operands bypass
top-level include/exclude discovery and run the named modules directly. If the
selected profile uses `files.sets`, each explicit file must match exactly one
set. Directory operands require a selected profile file policy, filter the
profile-discovered file set, and cannot be mixed with file operands.

`overkill run --workers N` requests a positive safe-integer worker count for a
worker-pool profile. The request replaces automatic sizing, then remains capped
by host parallelism, the profile's `execution.maxWorkers`, and the available
work-unit count. A plan-wide serial or single-worker constraint may reduce the
resolved count to one. Other process models reject the flag. `overkill list`
does not accept it.

`overkill merge-results` accepts run-record files and directories containing
run-record files. Directory operands inspect immediate regular `*.json` files
without recursing into artifact directories. Valid merged records discovered in
directories are ignored; explicitly supplied merged files are rejected. It validates that all inputs are completed shard records for
the same selected profile and planned run, then writes a non-replayable merged
record under the configured `runtimeStateDir`. The command uses ordinary
reporter configuration for that profile, delivers only final-result reporters,
and falls back to a first-party brief final-result reporter when no configured
final-result reporter remains. There is no `--reporter` lookup flag; reporters
are selected through imported configuration values, not package-name discovery
or a CLI registry.

### Help

`overkill help [command...]` and `<command> --help` render the same installed-version
command reference. `overkill --help` renders the top-level reference. Help works
offline, without project configuration, discovery, or runtime-state access. See
[Documentation Strategy](../documentation-strategy.md#installed-version-help).

### Property Corpus

Corpus commands use the typed runner APIs `inspectCorpus(...)`,
`promoteWitness(...)`, and `migrateCorpus(...)`. They are explicit operations;
test execution never rewrites checked-in entries.

| Command                                         | Purpose                                                                                       |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `overkill corpus inspect <path>`                | Show a decoded preview, graph references, and codec versions.                                 |
| `overkill corpus promote <witness> --to <path>` | Verify a witness input and save it as a checked-in regression entry at the named destination. |
| `overkill corpus migrate <path> --to <path>`    | Explicitly decode an entry with its historical reader and write the selected current format.  |

Semantics and compatibility policy:
[Property-Based Testing Resolution](../authoring/higher-test-layers.md#property-based-testing-resolution).

Corpus operations accept standalone witness files or a local cache index.
Inspection lists cache entry IDs; promotion and migration require `--entry <id>`
when reading an index. They create a new destination and reject existing files.
Custom codecs are selected explicitly with `--codec <module>` and optional
`--codec-export <name>` (default `default`), without collecting or executing tests.
Runner writers await a required `beforeWrite` preview callback before publication.

### History

The `history` namespace operates on runtime-owned run history under
`runtimeStateDir`. It does not run tests and it does not inspect checked-in
baseline artifacts, witnesses, or corpus entries.

| Command                                              | Behavior                                                                            | Reference                                                                                                         |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `overkill history list`                              | Show persisted run summaries, including pruned non-replayable summaries.            | [Reproducibility § Compact History](../architecture/reproducibility.md#compact-history)                           |
| `overkill history show <run-id>`                     | Inspect recorded failures, diffs, output, facts, and artifact availability.         | [Reproducibility § Retained Evidence Inspection](../architecture/reproducibility.md#retained-evidence-inspection) |
| `overkill history case --file <path> --title <text>` | Show compact observations for matching recorded cases.                              | same                                                                                                              |
| `overkill history compare <before-id> <after-id>`    | Compare retained work outcomes and recorded execution conditions.                   | [Reproducibility § Recorded Run Comparison](../architecture/reproducibility.md#recorded-run-comparison)           |
| `overkill history prune`                             | Apply retention to detailed run records, per-run artifacts, and compact history.    | [Reproducibility § Retention And Maintenance](../architecture/reproducibility.md#retention-and-maintenance)       |
| `overkill history prune --dry-run`                   | Print what `prune` would remove without deleting anything.                          | same                                                                                                              |
| `overkill history compact`                           | Rebuild or repair the compact history index from retained detailed records.         | same                                                                                                              |
| `overkill history clear`                             | Delete run history state under `runtimeStateDir`; requires confirmation or `--yes`. | same                                                                                                              |

`history list` and `history case` accept `--scope checkout|project`, defaulting
to `checkout`. Project scope includes originating-checkout identity on every
observation and marks legacy observations with unknown checkout provenance.
Exact run ids in `history show` and `history compare` address any
record in the shared project namespace. This does not change the checkout-local
scope of automatic `--last-failed` selection or duration-history scheduling.

`history list` shows run id, origin, start time, selected profile, test family,
aggregate status, duration, and replay availability. Aggregate status is one
of `passed`, `failed`, `runner-error`, `interrupted`, or `inconclusive`.

`history case` requires both file and title selectors and uses the existing file
and title matching rules against stored identities, without current discovery.
It returns every match with its structured case identity rather than choosing an
ambiguous match. Typed callers use `inspectCaseHistory` with an exact `CaseId`.

`history show` and `history compare` require explicit ids; neither silently
chooses the latest run. Their typed counterparts are `inspectRun` and
`compareRuns`. Read commands exit with status 0 when requested evidence can be read, including
records containing failed tests or comparisons containing regressions. Partial
evidence is marked unavailable in the output, and a readable summary whose
details were pruned remains inspectable. Missing requested records or indexes,
no matching case history, corrupt data, unsupported schemas, and unavailable
comparisons exit with status 2. A corrupt or unsupported record referenced by
`history list` produces a diagnostic on stderr and no summary rows. Invalid
arguments or configuration exit with status 3. Read commands never execute
tests, acquire the maintenance lock, or write runtime state. Inspection and
replay remain separate operations.

`history show` accepts repeatable `--work <key>`, `--attempt <index>`, and
`--failure <key>` selectors using keys printed by inspection. `--section`
selects summary, facts, diagnostics, diffs, output, or artifacts and may repeat.
`--limit`, `--max-bytes`, and `--cursor` bound and continue evidence queries.
Omitted selectors inspect the whole run; omitted sections use a compact summary
and diagnostic preview. Default pages contain at most 100 entries and 32 KiB of
rendered text, including continuation metadata. Repeat the same query and
limits with the returned cursor. Start again if the record changes. A byte
limit too small to return an advancing page is an argument error. Typed inspection uses the same
selection/projection model with structured work identities. Query omissions and
unavailable evidence remain explicit. These options never execute tests or
rewrite records. See [Selective Evidence Queries](../architecture/reproducibility.md#selective-evidence-queries).

Maintenance applies to the shared project namespace across checkouts.
Run `overkill history prune --dry-run` to preview retention under a changed
policy. A successful explicit `overkill history prune` reconciles accounting,
applies retention, and adopts the configured storage and retention policy.
It requires an idle store. Ordinary runs and automatic maintenance reject
conflicting policy. Use `overkill history compact` to repair incomplete history
commits before retrying prune. Compact repairs under the store's recorded policy
and never adopts the configured one. `history clear` rejects a conflicting policy.

`history clear` deletes detailed run records, per-run artifacts, compact run
summaries, and compact case/work history. It does not delete baselines,
witnesses, or fuzzing/property corpus directories. In a TTY it asks for
confirmation. Outside a TTY it requires `--yes`.

### Baseline

The `baseline` namespace groups operations on the on-disk baseline
artifacts. Verbs that execute tests (`update`, `apply`, `bootstrap`,
`diff`) accept the same selection, capability, output, and lifecycle
flags as `run`; they _are_ runs with different intended artifacts (see
`Flags vs Subcommands` below). `list` operates on disk only and does
not run tests.

The runner trusts the verb the user typed. `update`, `apply`,
and `bootstrap` write to disk regardless of the host
environment; if a CI workflow runs them, that is what the workflow
author intended. There is no environment-variable opt-in or environment-based
gate.

| Command                                  | Behavior                                                                                                                 | Reference                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `overkill baseline update [paths...]`    | **Day-to-day update.** Create missing, overwrite changed; **leave stale alone**. Default safe verb.                      | [Baselines And Snapshots § Update Workflow](../authoring/baselines-and-snapshots.md#update-workflow) |
| `overkill baseline apply [paths...]`     | **Full reconciliation.** Create missing, overwrite changed, **and remove stale orphans**. Explicit verb for the cleanup. | same                                                                                                 |
| `overkill baseline bootstrap [paths...]` | **First-time setup.** Only create missing baselines; do not touch existing files. For brand-new suites.                  | same                                                                                                 |
| `overkill baseline list [paths...]`      | Print all baselines on disk with their resolved identities. Does not run tests; does not write.                          | same                                                                                                 |
| `overkill baseline diff [paths...]`      | Show what `apply` would change. Runs tests but writes nothing.                                                           | same                                                                                                 |

### Benchmark

Benchmarks use a dedicated namespace because their primary artifact is
measurement data plus policy evaluation, not an ordinary test verdict.
Ordinary `run` and `list` reject a selected profile with `testFamily: 'benchmark'`
as an argument error. Names remain arbitrary, so a microtest profile named
`benchmark` is valid. Both `bench run` and `bench list` accept `--profile <name>`
(or `--profile=<name>`). When omitted, the sole benchmark profile is selected
from the complete registry. Zero or multiple benchmark profiles require an
explicit name; unknown names and other families are argument errors.

| Command                                        | Behavior                                                                            | Reference                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `overkill bench run [paths...]`                | Execute benchmark profiles through regular runner planning and results.             | [Benchmarking](../authoring/benchmarking.md)                       |
| `overkill bench list [paths...]`               | Print the resolved benchmark plan without executing bodies or resources.            | [Benchmarking](../authoring/benchmarking.md)                       |
| `overkill bench calibrate [paths...]`          | Capture optional calibration display references without executing benchmark bodies. | [Benchmarking](../authoring/benchmarking.md)                       |
| `overkill bench baseline update [paths...]`    | Update changed or missing performance baselines; leave stale baselines alone.       | [Baselines And Snapshots](../authoring/baselines-and-snapshots.md) |
| `overkill bench baseline apply [paths...]`     | Reconcile performance baselines, including stale removals.                          | same                                                               |
| `overkill bench baseline bootstrap [paths...]` | Create missing performance baselines without overwriting existing baselines.        | same                                                               |
| `overkill bench baseline list [paths...]`      | Print performance baselines on disk with their resolved identities.                 | same                                                               |
| `overkill bench baseline diff [paths...]`      | Show what benchmark baseline reconciliation would change without writing.           | same                                                               |

## Flags vs Subcommands

A subcommand exists when the _primary artifact_ the user expects from
the invocation is different from the default verdict:

- `run` produces an ordinary test verdict
- `list` produces a printed plan
- `replay` re-produces a past verdict
- `replay-witness` re-produces a single failure
- `merge-results` produces a derived aggregate record and final-result
    reporter output from completed shard records
- `history <verb>` inspects or maintains runtime-owned run history
- `baseline <verb>` produces or inspects baseline files (`update`,
    `apply`, and `bootstrap` write; `list` and `diff` do not write
    fresh content but operate inside the baseline namespace because
    the user's primary artifact is still baselines, not a verdict)
- `bench <verb>` produces benchmark plans, measurements, policies, and
    performance baseline artifacts

A flag refines or augments a `run`. It does not change what the user
asks for: they still want a verdict; the flag just shapes how the run
gets there or what extra artifacts are emitted alongside (`--debug`,
`--watch`, `--filter`, `--record`).

The destructive variant (`apply`, which removes stale entries) is its
own verb rather than a flag on `update` so that the dangerous behaviour
requires the user to type it deliberately.

Programmatically, the same distinction should exist as separate function
entrypoints rather than as hidden boolean flags.

## Configuration

| Flag              | Behavior                                                                                           | Reference                                         |
| ----------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `--config <path>` | Load project policy from an explicit config file instead of discovering root `overkill.config.ts`. | [Configuration](../architecture/configuration.md) |

`--config` changes where persistent project policy is loaded from. It is not a
general-purpose policy override channel, and Overkill should not add parallel
fixed-path config files for suite families such as unit, integration, or
browser runs. Those differences belong in named runner profiles selected
with `--profile <name>`. Benchmark policy uses the same registry with `testFamily: 'benchmark'`;
benchmark execution uses `overkill bench`.

## Selection And Iteration

| Flag                | Behavior                                                       | Reference                                                                                                                   |
| ------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `--filter '<expr>'` | Filter by annotations, identity, and file path.                | [Test Data And Selection § Filter Expression Grammar](../architecture/test-data-and-selection.md#filter-expression-grammar) |
| `--runtime <expr>`  | Filter by public runtime key, variant, or dimension.           | [Runtime Behavior § Runtime Selection](../architecture/runtime-behavior.md#runtime-selection)                               |
| `--title '<text>'`  | Title substring match.                                         | [Test Data And Selection § Local Iteration Workflow](../architecture/test-data-and-selection.md#local-iteration-workflow)   |
| `--file <path>`     | Restrict the run to a single file.                             | same                                                                                                                        |
| `--last-failed`     | Run tests that failed in compact history and persist this run. | same                                                                                                                        |
| `--watch`           | Rerun the selected suite with Node's built-in watcher.         | [Runtime Behavior § Watch-Mode Targeting](../architecture/runtime-behavior.md#watch-mode-targeting)                         |
| `--shard <i>/<n>`   | Select one-based shard `i` of `n` from the filtered set.       | [Runtime Behavior § Sharding](../architecture/runtime-behavior.md#sharding)                                                 |

Repeated `--runtime` flags combine with AND and compose with `--filter`:

```sh
overkill run --runtime browser
overkill run --runtime browser:chromium
overkill run --runtime browser.engine=chromium --runtime app
```

Runtime selectors match public runtime keys, not inner runtime names reused
inside a matrix. Exact `CaseId` selection is programmatic API-only.

Failure output labels copyable commands for POSIX `sh`. A rerun is scoped using
the original expanded collection and runs current code. When the CLI selector
would cover more work, output names that scope and omits the command. A
compatible retained witness takes precedence.

## Capability And Execution

- `--profile <name>` selects an ordinary runner profile, such as `unit`,
    `backend-http`, or `ui-browser`. A selected benchmark family requires
    `overkill bench`; the name `benchmark` is valid for ordinary families.
    See [Microtests And Capabilities](../authoring/microtests-and-capabilities.md).
- Process model and scheduling come from the selected profile. There is no
    first-party request-level execution override in the current concept.
- `--coverage` requests aggregate V8 coverage for this run. It preserves the
    microtest profile's process model and scheduling, and is rejected for every
    other test family before discovery starts.

Process usage measurement and budgets come from the selected profile's
`processUsage` configuration. Budgets require `measure: true`.
See [Runtime Behavior § Process Budgets](../architecture/runtime-behavior.md#process-budgets).

## Output And Capture

`--unbounded-diagnostics` requests expanded diagnostic volume for this run.
It lifts capture/serialization volume caps and the per-run storage
cap, while preserving cycle detection, traversal-work limits, timeouts, and the
shared-store ceiling. It does not enable debug, persistence, or unsupported
capture, and it does not disable human rendering limits. The programmatic
equivalent is `RunRequest.diagnosticVolume: 'unbounded'`; ordinary requests use
`'bounded'`. Commands that execute tests accept the flag, including `replay` and
`replay-witness`. Replay keeps the recorded volume unless the flag raises it. The
printed rerun command repeats the flag when the failed run used it. See
[Failure Artifacts](../authoring/failure-artifacts.md#serialization-storage-and-rendering-boundaries).

| Flag           | Behavior                                                                 | Reference                                                                                               |
| -------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `--no-capture` | Pass capture-capable stdout/stderr live. Invalid for microtest profiles. | [Runtime Behavior § Console Output Capture](../architecture/runtime-behavior.md#console-output-capture) |

## Lifecycle And Edge Cases

| Flag                       | Behavior                                                                                              | Reference                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `--seed <n>`               | Override the run seed with a nonnegative base-10 integer.                                             | [Reproducibility](../architecture/reproducibility.md)   |
| `--order <mode>`           | Choose `seeded` or `lexical`; default is `seeded`.                                                    | [Runtime Behavior](../architecture/runtime-behavior.md) |
| `--record`                 | Persist a detailed run record and update compact history.                                             | [Reproducibility](../architecture/reproducibility.md)   |
| `--record-for-merge`       | Persist a shard record and defer compact history to the merge.                                        | same                                                    |
| `--debug`                  | Emit a structured debug artifact for every test in the resolved set.                                  | [Test Debug Mode](../authoring/debug-mode.md)           |
| `--debug-scope <selector>` | Emit a debug artifact for matching tests without filtering the run; repeat to combine scopes with OR. | same                                                    |
| `--timings`                | Collect precise runner timing diagnostics for this run.                                               | [Run Timings](../architecture/run-timings.md)           |
| `--verbose`                | Include per-file peak process usage and other expanded diagnostics.                                   | [Runtime Behavior](../architecture/runtime-behavior.md) |

This list intentionally omits flags that are still under design (e.g.
`--since <ref>`); when those land, this table is the
place they should be registered.

## Terminal Capability Detection

Color, animation, and progress UI obey:

- `NO_COLOR` (any value): disables color
- `FORCE_COLOR`: forces color and chooses depth
- `TERM=dumb`: disables ANSI control sequences
- not-a-TTY (`stdout.isTTY === false`): disables progress UI, defaults
    to a non-animated reporter

Terminal width detection uses `process.stdout.columns`; updates on
`SIGWINCH`. Reporters wrap or truncate diff output accordingly.

An explicitly configured `@overkill-dev/reporter-dot` still streams compact
progress marks in non-interactive output. Non-interactive mode disables
cursor-control reflow only; it does not silence dot progress.

`bench run` and `bench list` share `--file`, `--title`, `--filter`,
`--runtime`, `--order`, `--seed`, and `--shard` with ordinary commands.
Use `--filter 'workload=small'` to select a resolved workload name. Workload
names also support the existing substring and glob filter operators.
`bench run` also supports `--no-capture`, `--timings`, and `--workers`;
`bench list` supports `--with-locations` and `--with-orphans`.
`--coverage` remains microtest-only.

The `bench run` flags `--cpu-profile` and `--heap-profile` collect
diagnostic profiles for every eligible workload in the selected run.
`--filter` is optional. Unsupported targets still execute and report why
profiling was unavailable. Profile artifacts are separate from benchmark
budgets and baselines. See [Workload Profiling](../authoring/benchmarking.md#workload-profiling).

### Witness replay options

`overkill replay-witness <path>` accepts `--config`, `--profile`, `--seed`,
`--record`, `--timings`, and `--unbounded-diagnostics`. Omit `--profile` only when exactly one property
profile is configured. Simulation replay requires an explicit profile. The
selected profile supplies loaders,
capability restrictions, and execution supervision. Property profiles require
buffered capture, so `--no-capture` is rejected.

Replay restores only the target input. Nested witnesses run the enclosing case
under current seed and corpus policy. The witness's property seed is provenance,
not a substitute for the enclosing run seed. Simulation replay restores the
witness through a fresh resource owner before running current handlers.
