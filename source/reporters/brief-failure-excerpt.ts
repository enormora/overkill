import type { FailedCheck, FailedLeafCheck } from '../assertion-protocol/assertion-node-shape.ts';
import type { Diff } from '../diff/diff-shape.ts';
import { currentFailureArtifactPolicy } from '../engine/execution-observation.ts';
import type { ReportingContext } from '../engine/reporting-context.ts';
import type { TestFailure } from '../engine/run-result.ts';
import { formatDiff } from './line-failure-rendering.ts';
import { formatSerializedValue } from './serialized-value-rendering.ts';

const excerptByteLimit = 480;
const excerptLineLimit = 3;
const hexadecimal = 16;
const pairedSeparator = ' | ';
const minimumOperandBytes = 12;
const operandCount = 2;

export type BriefExcerptOmissions = {
    readonly markOmission: () => void;
    readonly hasOmissions: () => boolean;
};

export function createBriefExcerptOmissions(): BriefExcerptOmissions {
    let omitted = false;
    return {
        markOmission() {
            omitted = true;
        },
        hasOmissions() {
            return omitted;
        }
    };
}

type ExcerptLimits = { readonly bytes: number; readonly lines: number; readonly omissions: BriefExcerptOmissions; };

function byteLength(text: string): number {
    return Buffer.byteLength(text, 'utf8');
}

function hasMismatch(check: FailedLeafCheck): boolean {
    return check.diff !== null || formatSerializedValue(check.expected) !== formatSerializedValue(check.actual);
}

function firstMismatch(checks: readonly FailedCheck[]): FailedLeafCheck | null {
    for (const check of checks) {
        if (check.kind === 'leaf' && hasMismatch(check)) {
            return check;
        }
        const child = check.kind === 'composite' ? firstMismatch(check.children) : null;
        if (child !== null) {
            return child;
        }
    }
    return null;
}

function clipExcerpt(text: string, limit: number, omissions: BriefExcerptOmissions): string {
    if (byteLength(text) <= limit) {
        return text;
    }
    omissions.markOmission();
    const marker = limit >= byteLength('…') ? '…' : '~';
    let excerpt = '';
    for (const character of text) {
        if (byteLength(excerpt + character + marker) > limit) {
            break;
        }
        excerpt += character;
    }
    return excerpt + marker;
}

function displayExcerptText(text: string): string {
    return text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, function escapeControl(character) {
        return String.raw`\u{${character.codePointAt(0)?.toString(hexadecimal)}}`;
    });
}

function pairExcerpt(first: string, second: string, limits: ExcerptLimits): readonly string[] {
    const separators = limits.lines === 1 ? byteLength(pairedSeparator) : 1;
    const half = Math.floor((limits.bytes - separators) / operandCount);
    if (half < minimumOperandBytes) {
        limits.omissions.markOmission();
        return [ clipExcerpt('detail truncated', limits.bytes, limits.omissions) ];
    }
    const pair = [ first, second ].map(function clip(operand) {
        return clipExcerpt(displayExcerptText(operand), half, limits.omissions);
    });
    return limits.lines === 1 ? [ pair.join(pairedSeparator) ] : pair;
}

function clipDiff(lines: readonly string[], limits: ExcerptLimits): readonly string[] {
    if (lines.length > limits.lines) {
        limits.omissions.markOmission();
    }
    const excerpt = lines.slice(0, limits.lines).map(displayExcerptText);
    const perLine = Math.floor((limits.bytes - excerpt.length + 1) / Math.max(1, excerpt.length));
    if (perLine < 1) {
        limits.omissions.markOmission();
        return [ clipExcerpt('detail truncated', limits.bytes, limits.omissions) ];
    }
    return excerpt.map(function clip(line, index) {
        const suffix = index === excerpt.length - 1 && lines.length > excerpt.length ? ' …' : '';
        return clipExcerpt(line + suffix, perLine, limits.omissions);
    });
}

function omittedHunkSuffix(hunks: number, lines: number, omissions: BriefExcerptOmissions): string {
    if (hunks === 1 && lines <= operandCount) {
        return '';
    }
    omissions.markOmission();
    return ' …';
}

function stringHunkExcerpt(
    diff: Extract<Diff, { readonly kind: 'string'; }>,
    limits: ExcerptLimits
): readonly string[] {
    const [ hunk ] = diff.hunks;
    if (hunk === undefined) {
        return [];
    }
    const [ removed ] = hunk.removed;
    const [ added ] = hunk.added;
    if (removed === undefined || added === undefined) {
        return clipDiff(formatDiff(diff), limits);
    }
    const suffix = omittedHunkSuffix(diff.hunks.length, hunk.removed.length + hunk.added.length, limits.omissions);
    return pairExcerpt(`- ${removed}`, `+ ${added}${suffix}`, limits);
}

function diffExcerpt(diff: Diff, limits: ExcerptLimits): readonly string[] {
    return diff.kind === 'string' ? stringHunkExcerpt(diff, limits) : clipDiff(formatDiff(diff), limits);
}

function failureChecks(failure: TestFailure): readonly FailedCheck[] {
    if (failure.kind === 'assertion') {
        return failure.checks;
    }
    return failure.kind === 'resource-check'
        ? failure.failures.map(function failedCheck(finding) {
            return finding.check;
        })
        : [];
}

export function renderBriefFailureExcerpt(
    failure: TestFailure,
    context: ReportingContext,
    omissions: BriefExcerptOmissions
): readonly string[] {
    const check = firstMismatch(failureChecks(failure));
    if (check === null) {
        return [];
    }
    const { rendering } = context.failureArtifacts ?? currentFailureArtifactPolicy();
    const limits = {
        bytes: Math.min(excerptByteLimit, rendering.valueBytes),
        lines: Math.min(excerptLineLimit, rendering.diffLines),
        omissions
    };
    if (check.diff !== null && check.diff.kind !== 'value') {
        return diffExcerpt(check.diff, limits);
    }
    const { expected, actual } = check.diff ?? check;
    return pairExcerpt(
        `expected: ${formatSerializedValue(expected)}`,
        `actual: ${formatSerializedValue(actual)}`,
        limits
    );
}

export function briefFailureExcerpt(failure: TestFailure, context: ReportingContext): readonly string[] {
    return renderBriefFailureExcerpt(failure, context, createBriefExcerptOmissions());
}
