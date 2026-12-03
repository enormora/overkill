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

type ExcerptLimits = { readonly bytes: number; readonly lines: number; };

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
        if (check.kind === 'composite') {
            const child = firstMismatch(check.children);
            if (child !== null) {
                return child;
            }
        }
    }
    return null;
}

function clipExcerpt(text: string, limit: number): string {
    if (byteLength(text) <= limit) {
        return text;
    }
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
        return `\\u{${character.codePointAt(0)?.toString(hexadecimal)}}`;
    });
}

function pairExcerpt(first: string, second: string, limits: ExcerptLimits): readonly string[] {
    const separators = limits.lines === 1 ? byteLength(pairedSeparator) : 1;
    const half = Math.floor((limits.bytes - separators) / operandCount);
    if (half < minimumOperandBytes) {
        return [ clipExcerpt('detail truncated', limits.bytes) ];
    }
    const pair = [ first, second ].map(function clip(operand) {
        return clipExcerpt(displayExcerptText(operand), half);
    });
    return limits.lines === 1 ? [ pair.join(pairedSeparator) ] : pair;
}

function clipDiff(lines: readonly string[], limits: ExcerptLimits): readonly string[] {
    const excerpt = lines.slice(0, limits.lines).map(displayExcerptText);
    const perLine = Math.floor((limits.bytes - excerpt.length + 1) / Math.max(1, excerpt.length));
    if (perLine < 1) {
        return [ clipExcerpt('detail truncated', limits.bytes) ];
    }
    return excerpt.map(function clip(line, index) {
        const suffix = index === excerpt.length - 1 && lines.length > excerpt.length ? ' …' : '';
        return clipExcerpt(line + suffix, perLine);
    });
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
    const moreLines = hunk.removed.length + hunk.added.length > operandCount || diff.hunks.length > 1;
    const suffix = moreLines ? ' …' : '';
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

export function briefFailureExcerpt(failure: TestFailure, context: ReportingContext): readonly string[] {
    const check = firstMismatch(failureChecks(failure));
    if (check === null) {
        return [];
    }
    const { rendering } = context.failureArtifacts ?? currentFailureArtifactPolicy();
    const limits = {
        bytes: Math.min(excerptByteLimit, rendering.valueBytes),
        lines: Math.min(excerptLineLimit, rendering.diffLines)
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
