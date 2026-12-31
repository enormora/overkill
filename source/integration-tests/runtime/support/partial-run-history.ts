import { join } from 'node:path';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { workIdentityKey } from '../../../test-backbone/identity.ts';
import { defineFixedOutputRenderer } from '../../../test-support/reporter-definition.ts';
import { createBriefReporter } from '../../../packages/reporter-brief/reporter-brief.entry-point.ts';
import {
    inspectRun,
    type RunCommand,
    type RunInspection,
    type RunOrchestrator,
    type RunnerResult
} from '../../../packages/run/run.entry-point.ts';
import { inHistoryProject } from '../../../test-support/history-cli-fixture.ts';
import { executeOverkillCommand, type CommandOutput } from '../../../test-support/overkill-command-fixture.ts';

const partialReceipt = 'selected=3 completed=2 unfinished=1 passed=0 failed=1';

type RetainedPage = Exclude<RunInspection, { readonly kind: 'unavailable'; }>;
type RecordedPartialRun = {
    readonly result: RunnerResult;
    readonly rendered: string;
    readonly page: RetainedPage;
    readonly shown: CommandOutput;
};

export const assertRetainedPartialRun = defineCompositeAssertion({
    name: 'retained partial run',
    assert(check, { page, rendered, shown }: RecordedPartialRun) {
        const summary = page.entries.find(function receipt(entry) {
            return entry.kind === 'summary';
        });
        if (summary === undefined) {
            throw new Error('Expected the partial run completion receipt.');
        }
        const runnerError = shown.stdout.split('\n').find(function isRunnerError(line) {
            return line.includes('runner error [run]');
        });
        return check.group([
            check.includes(rendered, partialReceipt),
            check.includes(rendered, 'execution=interrupted'),
            check.partialDeepEqual(summary.receipt, {
                selected: 3,
                completed: 2,
                unfinished: 1,
                verdicts: { fail: 1, crashed: 1 },
                execution: 'interrupted',
                resultStatus: 'failed'
            }),
            check.true(page.entries.some(function recordedFailure(entry) {
                return entry.kind === 'failure' && entry.owner.kind === 'work' &&
                    entry.owner.work.case.title === 'earlier failure' && entry.owner.attempt === 0;
            })),
            check.true(page.entries.some(function cancellation(entry) {
                return entry.kind === 'runner-error' && entry.owner.kind === 'run' && entry.error.subtype === 'crash' &&
                    entry.error.message.includes('cancelled');
            })),
            check.equal(shown.code, 0),
            check.includes(shown.stdout, partialReceipt),
            check.includes(shown.stdout, 'execution=interrupted'),
            check.includes(runnerError ?? '', 'cancelled')
        ]);
    }
});

type RetainedInspection = Pick<RecordedPartialRun, 'page' | 'shown'>;
async function inspectRetainedRun(cwd: string, result: RunnerResult): Promise<RetainedInspection> {
    const runId = result.context.id;
    const failure = result.perTest.find(function earlierFailure(entry) {
        return entry.id.title === 'earlier failure';
    });
    if (runId === null || failure === undefined) {
        throw new Error('Expected a recorded partial run with its earlier failure.');
    }
    const query = {
        work: [ failure.workId ],
        attempts: [],
        failures: [],
        sections: [ 'summary', 'diagnostics' ],
        limit: 100,
        maxBytes: 32_768,
        cursor: null
    } as const;
    const page = await inspectRun({ runtimeStateDir: join(cwd, '.overkill'), runId, query });
    if (page.kind !== 'detailed') {
        throw new Error('Expected detailed partial execution evidence.');
    }
    const shown = await executeOverkillCommand([
        'history',
        'show',
        runId,
        '--work',
        workIdentityKey(failure.workId),
        '--section',
        'summary',
        '--section',
        'diagnostics'
    ], { cwd });
    return { page, shown };
}

function configurePartialRun(invocation: RunCommand, cwd: string, writeLine: (line: string) => void): RunCommand {
    return {
        ...invocation,
        config: {
            ...invocation.config,
            reporters: [ ...invocation.config.reporters ?? [], createBriefReporter() ],
            runtimeStateDir: join(cwd, '.overkill'),
            outputRenderer: defineFixedOutputRenderer({
                render(intent) {
                    writeLine(intent.text);
                    return '';
                }
            })
        },
        request: { ...invocation.request, record: true }
    };
}

export async function observeRecordedPartialRun(
    runner: RunOrchestrator,
    invocation: RunCommand,
    signal: AbortSignal
): Promise<RecordedPartialRun> {
    return await inHistoryProject(async function inspectPartialRun(cwd) {
        const lines: string[] = [];
        const configured = configurePartialRun(invocation, cwd, function retain(line) {
            lines.push(line);
        });
        const result = await runner.run(configured, { timing: null, signal });
        return { result, rendered: lines.join('\n'), ...await inspectRetainedRun(cwd, result) };
    });
}
