import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
    defineCompositeAssertion,
    type CompositeAssertionReturn,
    type CompositeCheckBuilder
} from '@overkill-dev/test/assert';
import { workIdentityKey } from '../../../test-backbone/identity.ts';
import {
    inspectRun,
    type RunInspection,
    type RunInspectionEntry,
    type RunInspectionQuery
} from '../../../packages/run/run.entry-point.ts';
import {
    inHistoryProject,
    markUnexpectedTestImport,
    snapshotRuntimeState
} from '../../../test-support/history-cli-fixture.ts';
import { readRecordedRunId, writeMixedFailureProject } from '../../../test-support/history-show-fixture.ts';
import {
    executeCheckoutOverkillBinary,
    executeOverkillCommand,
    type CommandOutput
} from '../../../test-support/overkill-command-fixture.ts';

type CheckBuilder = CompositeCheckBuilder<'assert'>;
type CheckResult = CompositeAssertionReturn<'assert'>;
type InspectionTarget = { readonly runtimeStateDir: string; readonly runId: string; };
type InspectionProject = InspectionTarget & { readonly cwd: string; };

const inspectionQuery: RunInspectionQuery = {
    work: [],
    attempts: [],
    failures: [],
    sections: [],
    limit: 100,
    maxBytes: 32_768,
    cursor: null
};

async function checkMixedOperands(check: CheckBuilder, target: InspectionTarget): Promise<CheckResult> {
    const page = await inspectRun({ ...target, query: { ...inspectionQuery, sections: [ 'diffs' ] } });
    if (page.kind !== 'detailed') {
        throw new Error('Expected retained comparison operands.');
    }
    const operands = Object.fromEntries(page.entries.flatMap(function operand(entry) {
        return entry.kind === 'diff' && entry.owner.kind === 'work'
            ? [ [ entry.owner.work.case.title, entry.check.actual ] as const ]
            : [];
    }));
    return check.group([
        check.partialDeepEqual(operands, {
            'repeat one': { kind: 'number', value: 1 },
            'repeat two': { kind: 'number', value: 1 },
            distinct: { kind: 'number', value: 2 },
            'long one': { kind: 'string', truncation: { reason: 'string-bytes' } },
            'long two': { kind: 'string', truncation: { reason: 'string-bytes' } },
            cycle: { kind: 'array', entries: [ { value: { kind: 'circular', reference: 1 } } ] }
        }),
        check.deepEqual([ operands['long one'] ], [ operands['long two'] ])
    ]);
}

type SelectedPages = {
    readonly first: RunInspection;
    readonly next: RunInspection;
    readonly cliFirst: CommandOutput;
    readonly cliNext: CommandOutput;
    readonly cursor: string;
    readonly work: string;
};

async function readSelectedPages(
    project: InspectionProject,
    owner: WorkFailureOwner,
    key: string
): Promise<SelectedPages> {
    const { cwd, runId, runtimeStateDir } = project;
    const query: RunInspectionQuery = {
        ...inspectionQuery,
        sections: [ 'diagnostics', 'diffs' ],
        work: [ owner.work ],
        attempts: [ 0 ],
        failures: [ key ],
        limit: 1
    };
    const work = workIdentityKey(owner.work);
    const args = [
        'history',
        'show',
        runId,
        '--work',
        work,
        '--attempt',
        '0',
        '--failure',
        key,
        '--section',
        'diagnostics',
        '--section',
        'diffs',
        '--limit',
        '1'
    ];
    const first = await inspectRun({ runtimeStateDir, runId, query });
    if (first.kind === 'unavailable' || first.nextCursor === null) {
        throw new Error('Expected a continuation to the comparison.');
    }
    const cursor = first.nextCursor;
    const [ cliFirst, cliNext, next ] = await Promise.all([
        executeOverkillCommand(args, { cwd }),
        executeOverkillCommand([ ...args, '--cursor', cursor ], { cwd }),
        inspectRun({ runtimeStateDir, runId, query: { ...query, cursor } })
    ]);
    return { first, next, cliFirst, cliNext, cursor, work };
}

async function checkSelectedPages(
    check: CheckBuilder,
    project: InspectionProject,
    failure: FailureEntry
): Promise<CheckResult> {
    const { key, owner } = failure;
    if (owner.kind !== 'work') {
        throw new Error('Expected a work-owned failure.');
    }
    const { first, next, cliFirst, cliNext, cursor, work } = await readSelectedPages(project, owner, key);
    return check.group([
        check.partialDeepEqual(first, { entries: [ { kind: 'failure', key, owner } ], omittedMatches: 1 }),
        check.partialDeepEqual(next, {
            entries: [ { kind: 'diff', key, owner, check: { actual: { kind: 'number', value: 1 } } } ],
            nextCursor: null,
            omittedMatches: 0
        }),
        check.deepEqual(
            {
                codes: [ cliFirst.code, cliNext.code ],
                cursor: cliFirst.stdout.includes(`Continue with --cursor ${cursor}`),
                diagnostic: cliFirst.stdout.includes(`failure ${key} [${work} attempt 0]`),
                grouped: cliFirst.stdout.includes('occurrences=2'),
                diff: cliNext.stdout.includes(`diff ${key} [${work} attempt 0]`)
            },
            { codes: [ 0, 0 ], cursor: true, diagnostic: true, grouped: false, diff: true }
        )
    ]);
}

type FailureEntry = Extract<RunInspectionEntry, { readonly kind: 'failure'; }>;
type WorkFailureOwner = Extract<FailureEntry['owner'], { readonly kind: 'work'; }>;

function checkMixedMembership(check: CheckBuilder, failures: readonly FailureEntry[]): CheckResult {
    const members = failures.map(function membership({ owner }) {
        return owner.kind === 'work' ? `${owner.work.case.title}:${owner.attempt}` : owner.kind;
    });
    return check.deepEqual(
        members.toSorted(function alphabetical(left, right) {
            return left.localeCompare(right);
        }),
        [ 'cycle:0', 'distinct:0', 'long one:0', 'long two:0', 'repeat one:0', 'repeat two:0' ]
    );
}

function findRepeatedFailure(failures: readonly FailureEntry[]): FailureEntry {
    const member = failures.find(function firstRepeat({ owner }) {
        return owner.kind === 'work' && owner.work.case.title === 'repeat one';
    });
    if (member === undefined) {
        throw new Error('Expected the first repeated failure.');
    }
    return member;
}

async function checkMixedPreview(check: CheckBuilder, project: InspectionProject): Promise<CheckResult> {
    const { cwd, runId } = project;
    const preview = await executeOverkillCommand([ 'history', 'show', runId ], { cwd });
    return check.group([
        check.equal(preview.code, 0),
        check.deepEqual(preview.stdout.match(/occurrences=\d+/gu) ?? [], [ 'occurrences=2' ])
    ]);
}

async function readMixedFailures(target: InspectionTarget): Promise<readonly FailureEntry[]> {
    const query: RunInspectionQuery = { ...inspectionQuery, sections: [ 'diagnostics' ] };
    const page = await inspectRun({ ...target, query });
    if (page.kind !== 'detailed') {
        throw new Error('Expected retained mixed failures.');
    }
    return page.entries.filter(function failure(entry) {
        return entry.kind === 'failure';
    });
}

async function checkMixedHistory(check: CheckBuilder, project: InspectionProject): Promise<CheckResult> {
    const { cwd, runtimeStateDir } = project;
    const before = await snapshotRuntimeState(runtimeStateDir);
    const failures = await readMixedFailures(project);
    const preview = await checkMixedPreview(check, project);
    const operands = await checkMixedOperands(check, project);
    const pages = await checkSelectedPages(check, project, findRepeatedFailure(failures));
    const files = await readdir(cwd);
    const observed = {
        imported: files.includes('test-imported'),
        state: await snapshotRuntimeState(runtimeStateDir)
    };
    return check.group([
        checkMixedMembership(check, failures),
        preview,
        operands,
        pages,
        check.deepEqual(observed, { imported: false, state: before })
    ]);
}

export const assertRecordedMixedFailures = defineCompositeAssertion({
    name: 'recorded mixed failures',
    async assert(check) {
        return await inHistoryProject(async function inspectMixedFailures(cwd) {
            await writeMixedFailureProject(cwd);
            const live = await executeCheckoutOverkillBinary([ 'run', '--record', 'example.ts' ], { cwd }, 60_000);
            const runId = await readRecordedRunId(cwd);
            await markUnexpectedTestImport(cwd, 'example.ts');
            return check.group([
                check.equal(live.code, 1),
                check.deepEqual(live.stdout.match(/occurrences=\d+/gu) ?? [], [ 'occurrences=2' ]),
                await checkMixedHistory(check, { cwd, runtimeStateDir: join(cwd, '.overkill'), runId })
            ]);
        });
    }
});
