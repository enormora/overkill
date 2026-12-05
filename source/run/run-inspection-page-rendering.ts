import { match, P } from 'ts-pattern';
import { formatCaseId, workIdentityKey } from '../engine/identity.ts';
import { failureFollowUpLines } from '../reporters/failure-follow-up-rendering.ts';
import { formatDiff } from '../reporters/line-failure-rendering.ts';
import { formatSerializedValue } from '../reporters/serialized-value-rendering.ts';
import type { RunInspection, RunInspectionEntry, RunInspectionOwner } from './run-inspection-types.ts';

type ReadablePage = Exclude<RunInspection, { readonly kind: 'unavailable'; }>;
type Entry<Kind extends RunInspectionEntry['kind']> = Extract<RunInspectionEntry, { readonly kind: Kind; }>;
const hexadecimal = 16;

function escapeTerminalText(value: string): string {
    return value.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, function escapeControl(character) {
        return character === '\n' ? character : String.raw`\u{${character.codePointAt(0)?.toString(hexadecimal)}}`;
    });
}

function formatOwner(owner: RunInspectionOwner): string {
    if (owner.kind === 'run') {
        return 'run';
    }
    const identity = owner.kind === 'work' ? workIdentityKey(owner.work) : formatCaseId(owner.case);
    return owner.attempt === null ? identity : `${identity} attempt ${owner.attempt}`;
}

function describeSections(page: ReadablePage): readonly string[] {
    const excluded = Object.entries(page.sections).flatMap(function projectExcluded([ section, state ]) {
        return state === 'query-excluded' ? section : [];
    });
    const details = Object.entries(page.sections).flatMap(function projectAvailability([ section, state ]) {
        return match(state)
            .with('empty', function () {
                return [ `${section}: no retained matches.` ];
            })
            .with('available', 'query-excluded', function () {
                return [];
            })
            .otherwise(function () {
                return [ `${section}: ${state}.` ];
            });
    });
    return excluded.length === 0 ? details : [ ...details, `Sections excluded by query: ${excluded.join(', ')}.` ];
}

function describePageSelection(page: ReadablePage): readonly string[] {
    if (page.selectionApplied) {
        return [ 'Evidence outside the requested selection is excluded.' ];
    }
    return page.diagnosticPreview ? [ 'Diagnostic preview omits passing and skipped work and attempt rows.' ] : [];
}

function describeContinuation(page: ReadablePage): readonly string[] {
    if (page.nextCursor !== null) {
        return [ `${page.omittedMatches} more matching entries. Continue with --cursor ${page.nextCursor}` ];
    }
    return page.entries.length === 0 ? [ 'No retained entries matched the query.' ] : [];
}

export function renderInspectionMetadata(page: ReadablePage): readonly string[] {
    const kind = page.recordKind === null ? '' : ` (${page.recordKind})`;
    const detail = page.detailAvailability === 'available' ? [] : [ `Detailed evidence: ${page.detailAvailability}.` ];
    return [
        `Historical run ${page.runId}${kind} ${page.status} ${page.startedAt}`,
        ...detail,
        ...describeSections(page),
        ...describePageSelection(page),
        ...describeContinuation(page)
    ]
        .map(escapeTerminalText);
}

function renderSummary(value: Entry<'summary'>['value']): readonly string[] {
    return match(value)
        .with(null, function () {
            return [ 'No result was recorded.' ];
        })
        .with({ profile: P.string }, function ({ profile, testFamily }) {
            return [ `Profile ${profile} (${testFamily})` ];
        })
        .otherwise(function renderCounts(summary) {
            const { planned, passed, failed, inconclusive, skipped, crashed, processExhausted, runtimePolicy } =
                summary;
            return [
                `Result planned=${planned} passed=${passed} failed=${failed} inconclusive=${inconclusive} ` +
                `skipped=${skipped} crashed=${crashed} process-exhausted=${processExhausted} ` +
                `runtime-policy=${runtimePolicy}`
            ];
        });
}

function renderFailure(entry: Entry<'failure'>, preview: readonly string[]): readonly string[] {
    const marker = 'Repeated diagnostic member';
    const details = preview.filter(function isDetail(line) {
        return line !== marker;
    });
    const summary = preview.includes(marker) ? 'repeated diagnostic' : entry.summary;
    const source = entry.location;
    const location = source?.kind === 'known' ? `${source.file}:${source.line ?? '?'} ` : '';
    return [ `failure ${entry.key} [${formatOwner(entry.owner)}] ${location}${summary}`, ...details ];
}

function renderDifference(entry: Entry<'diff'>): readonly string[] {
    const { check } = entry;
    const values = check.diff === null
        ? [ `expected: ${formatSerializedValue(check.expected)}`, `actual: ${formatSerializedValue(check.actual)}` ]
        : formatDiff(check.diff);
    return [ `diff ${entry.key} [${formatOwner(entry.owner)}] ${check.summary}`, ...values ];
}

function renderArtifact(entry: Entry<'artifact'>): readonly string[] {
    const omission = entry.omission === null ? '' : ` (${entry.omission})`;
    return [
        `artifact ${entry.id.subtype} [${formatOwner(entry.owner)}] ${entry.availability}${omission}`,
        ...entry.files.map(function renderFile(file) {
            return `  ${file.path} (${file.availability})`;
        })
    ];
}

function renderOutput(entry: Entry<'output'>): readonly string[] {
    const { stream, truncated, text } = entry.value;
    const completeness = truncated ? ' (capture truncated)' : '';
    return [ `${stream} [${formatOwner(entry.owner)}]${completeness} ${text}` ];
}

function renderOmission(entry: Entry<'response-truncated'>): readonly string[] {
    const key = entry.key === null ? '' : ` ${entry.key}`;
    return [ `${entry.section} entry${key} omitted by the response byte limit.` ];
}

export function renderInspectionEntry(
    entry: RunInspectionEntry,
    preview: (() => readonly string[]) | null
): readonly string[] {
    const lines = match(entry)
        .with({ kind: 'summary' }, function ({ value }) {
            return renderSummary(value);
        })
        .with({ kind: 'facts' }, function ({ name, value }) {
            return [ `${name}: ${JSON.stringify(value)}` ];
        })
        .with(
            { kind: P.union('work', 'attempt') },
            function renderVerdict(item) {
                return [ `${item.verdict ?? 'no recorded result'} ${formatOwner(item.owner)}` ];
            }
        )
        .with({ kind: 'failure' }, function (failure) {
            return renderFailure(failure, preview?.() ?? []);
        })
        .with(
            { kind: 'runner-error' },
            function ({ owner, error }) {
                return [ `runner error [${formatOwner(owner)}] ${error.message}` ];
            }
        )
        .with(
            { kind: 'resource-finding' },
            function ({ resource, finding }) {
                return [ `resource failure [run] ${resource}: ${finding.summary}` ];
            }
        )
        .with({ kind: 'diff' }, renderDifference)
        .with({ kind: 'output' }, renderOutput)
        .with({ kind: 'artifact' }, renderArtifact)
        .with({ kind: 'benchmark-profile-omission' }, function ({ work, profile, status, cause, reason }) {
            const limit = cause === 'storage-limit' ? ' (storage limit)' : '';
            return [ `benchmark profile ${profile} [${workIdentityKey(work)}] ${status}${limit}: ${reason}` ];
        })
        .with({ kind: 'follow-up' }, function ({ value }) {
            return Array.from(failureFollowUpLines([ value ]));
        })
        .with({ kind: 'response-truncated' }, renderOmission)
        .exhaustive();
    return lines.map(escapeTerminalText);
}
