# `@overkill-dev/reporter-brief`

Token-conscious managed stdout reporter for Overkill test runs.

```ts
import { createPlainOutputRenderer, execute } from '@overkill-dev/engine';
import { createBriefReporter } from '@overkill-dev/reporter-brief';

await execute(testPlan, {
    execution: { mode: 'serial-in-process' },
    outputRenderer: createPlainOutputRenderer(),
    reporters: [ createBriefReporter() ],
    runFacts: {},
    startedAt: new Date().toISOString()
});
```

The reporter declares `stdout-managed-primary`. It emits run start, sparse
progress, failed-test causes, runner errors, and final counts. It does not emit
ANSI color, cursor control, or passing test lines. Failed assertion lines carry
source-location annotations when the failed check has one.

Precise timing summaries list up to five runner overhead spans above 500 ms.

Use `createBriefFinalResultReporter()` from the same package for completed
results without a live event stream. It returns a final-result reporter using
the same managed stdout sink, failure annotations, counts, evidence, and timing
output. It prints final failure causes and runner errors before the summary,
without run-start, progress, retry, or passing-test lines. Recovered retry
failures are not printed as final failures. Both factories are also exported
from `@overkill-dev/test/reporters`.

Both factories print the first detail for each complete repeated diagnostic and
report exact occurrence counts with up to three work and attempt references.
The live reporter keeps its retry notices and counts failure details from final
attempts. Historical previews also group complete diagnostics from recorded
failed attempts. Group totals report how many member references were omitted.
Use `inspectRun` to see individual failures when detailed evidence was retained.

Both brief reporters include a completion receipt on the final line. It reports
selected, completed, and unfinished work, final verdict counts, execution
completion, runner errors, and known evidence omissions. A terminal runner
verdict counts as completed work. An attempt alone does not. `?` means a count
is unavailable, and `evidence=unverified` does not certify complete evidence.
