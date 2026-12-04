import { formatCaseId, workIdentityKey } from '../engine/identity.ts';
import { failureFollowUpLines } from '../reporters/failure-follow-up-rendering.ts';
import { formatDiff } from '../reporters/line-failure-rendering.ts';
import { formatSerializedValue } from '../reporters/serialized-value-rendering.ts';
import type { RunInspection, RunInspectionEntry, RunInspectionOwner } from './run-inspection-types.ts';

function safeText(value: string): string {
    return value.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, function escape(character) {
        return character === '\n' ? character : `\\u{${character.codePointAt(0)?.toString(16)}}`;
    });
}

function formatOwner(owner: RunInspectionOwner): string {
    if (owner.kind === 'run') {
        return 'run';
    }
    const identity = owner.kind === 'work' ? workIdentityKey(owner.work) : formatCaseId(owner.case);
    return owner.attempt === null ? identity : `${identity} attempt ${owner.attempt}`;
}

export function renderInspectionMetadata(page: Exclude<RunInspection, { readonly kind: 'unavailable'; }>): readonly string[] {
    const kind = page.recordKind === null ? '' : ` (${page.recordKind})`;
    const lines = [ `Historical run ${page.runId}${kind} ${page.status} ${page.startedAt}` ];
    if (page.detailAvailability !== 'available') {
        lines.push(`Detailed evidence: ${page.detailAvailability}.`);
    }
    const excluded: string[] = [];
    for (const [ section, state ] of Object.entries(page.sections)) {
        if (state === 'query-excluded') {
            excluded.push(section);
        } else if (state === 'empty') {
            lines.push(`${section}: no retained matches.`);
        } else if (state !== 'available') {
            lines.push(`${section}: ${state}.`);
        }
    }
    if (excluded.length > 0) {
        lines.push(`Sections excluded by query: ${excluded.join(', ')}.`);
    }
    if (page.selectionApplied) {
        lines.push('Evidence outside the requested selection is excluded.');
    }
    if (page.diagnosticPreview && !page.selectionApplied) {
        lines.push('Diagnostic preview omits passing and skipped work and attempt rows.');
    }
    if (page.entries.length === 0 && page.nextCursor === null) {
        lines.push('No retained entries matched the query.');
    }
    if (page.nextCursor !== null) {
        lines.push(`${page.omittedMatches} more matching entries. Continue with --cursor ${page.nextCursor}`);
    }
    return lines.map(safeText);
}

function* renderEntry(entry: RunInspectionEntry, preview: (() => readonly string[]) | null): Iterable<string> {
    switch (entry.kind) {
        case 'summary':
            if (entry.value === null) {
                yield 'No result was recorded.';
            } else if ('planned' in entry.value) {
                const { planned, passed, failed, inconclusive, skipped, crashed, processExhausted, runtimePolicy } = entry.value;
                yield `Result planned=${planned} passed=${passed} failed=${failed} inconclusive=${inconclusive} ` +
                    `skipped=${skipped} crashed=${crashed} process-exhausted=${processExhausted} runtime-policy=${runtimePolicy}`;
            } else {
                yield `Profile ${entry.value.profile} (${entry.value.testFamily})`;
            }
            break;
        case 'facts':
            yield `${entry.name}: ${JSON.stringify(entry.value)}`;
            break;
        case 'work':
        case 'attempt':
            yield `${entry.verdict ?? 'no recorded result'} ${formatOwner(entry.owner)}`;
            break;
        case 'failure': {
            const details = preview?.() ?? [];
            const repeated = details.includes('Repeated diagnostic member');
            const location = entry.location?.kind === 'known' ? `${entry.location.file}:${entry.location.line ?? '?'} ` : '';
            yield `failure ${entry.key} [${formatOwner(entry.owner)}] ${location}${repeated ? 'repeated diagnostic' : entry.summary}`;
            yield* details.filter(line => line !== 'Repeated diagnostic member');
            return;
        }
        case 'runner-error':
            yield `runner error [${formatOwner(entry.owner)}] ${entry.error.message}`;
            break;
        case 'resource-finding':
            yield `resource failure [run] ${entry.resource}: ${entry.finding.summary}`;
            break;
        case 'diff':
            yield `diff ${entry.key} [${formatOwner(entry.owner)}] ${entry.check.summary}`;
            if (entry.check.diff !== null) {
                yield* formatDiff(entry.check.diff);
            } else {
                yield `expected: ${formatSerializedValue(entry.check.expected)}`;
                yield `actual: ${formatSerializedValue(entry.check.actual)}`;
            }
            break;
        case 'output':
            yield `${entry.value.stream} [${formatOwner(entry.owner)}]${entry.value.truncated ? ' (capture truncated)' : ''} ${entry.value.text}`;
            break;
        case 'artifact':
            yield `artifact ${entry.id.subtype} [${formatOwner(entry.owner)}] ${entry.availability}${entry.omission === null ? '' : ` (${entry.omission})`}`;
            for (const file of entry.files) {
                yield `  ${file.path} (${file.availability})`;
            }
            break;
        case 'follow-up':
            yield* failureFollowUpLines([ entry.value ]);
            break;
        case 'response-truncated':
            yield `${entry.section} entry${entry.key === null ? '' : ` ${entry.key}`} omitted by the response byte limit.`;
            break;
    }
    yield* preview?.() ?? [];
}

export function renderInspectionEntry(entry: RunInspectionEntry, preview: (() => readonly string[]) | null): readonly string[] {
    return Array.from(renderEntry(entry, preview), safeText);
}
