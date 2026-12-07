import { previewDiagnosticText } from '../compare/diagnostic-text.ts';
import colors from 'yoctocolors';
import { currentFailureArtifactPolicy, withFailureArtifactContext } from '../engine/execution-observation.ts';
import { serializedValueSchema } from '../compare/serialized-value-schema.ts';
import type { SerializedValue } from '../compare/serialized-value.ts';
import type {
    ArrayDiffOperation,
    CompleteDiff,
    Diff,
    DiffPathSegment,
    MapDiffOperation,
    ObjectDiffOperation,
    SetDiffOperation
} from '../diff/diff-shape.ts';
import type { FailedCheck, ResolvableSourceLocation } from '../assertion-protocol/assertion-node-shape.ts';
import {
    formatAssertionSourceLocations,
    formatDefinitionLocations,
    formatSourceLocation,
    type ReportingContext
} from '../engine/reporting-context.ts';
import type { TestFailure } from '../engine/run-result.ts';
import { primaryFailureSourceLocation } from './failure-location.ts';
import { formatMultilineSerializedValue, formatSerializedValue, keyText } from './serialized-value-rendering.ts';

type PropertySegment = Extract<DiffPathSegment, { readonly kind: 'property'; }>;

type MapSegment = Extract<DiffPathSegment, { readonly kind: 'map-key' | 'map-value'; }>;

type SetSegment = Extract<DiffPathSegment, { readonly kind: 'set-value'; }>;

type KeyedSegment = MapSegment | PropertySegment | SetSegment;

export function formatFailureLocation(
    failure: TestFailure | undefined,
    definitionLocations: readonly ResolvableSourceLocation[],
    context: ReportingContext
): string | null {
    const assertion = failure === undefined ? null : primaryFailureSourceLocation(failure);
    const source = assertion === null ? null : formatSourceLocation(assertion, context);
    return source ?? formatDefinitionLocations(definitionLocations, context).primary;
}

function truncateBytes(value: string): string {
    const limit = currentFailureArtifactPolicy().rendering.valueBytes;
    const preview = previewDiagnosticText(value, limit);
    return preview.truncated ? `${preview.text}\n... rendering truncated after ${Math.min(limit, 65_536)} bytes` : preview.text;
}

function truncateLines(value: string): string {
    const blockLineLimit = currentFailureArtifactPolicy().rendering.diffLines;
    const lines = value.split('\n');

    if (lines.length <= blockLineLimit) {
        return value;
    }

    return [
        ...lines.slice(0, blockLineLimit),
        `... truncated ${lines.length - blockLineLimit} lines`
    ]
        .join('\n');
}

function truncateRenderedValue(value: string): string {
    return truncateLines(truncateBytes(value));
}

function parseParameterIdentity(parameters: string): unknown {
    try {
        return JSON.parse(parameters) as unknown;
    } catch {
        return null;
    }
}

function renderParameterIdentity(parameters: string): string {
    const value = serializedValueSchema.safeParse(parseParameterIdentity(parameters));
    return value.success ? formatMultilineSerializedValue(value.data) : parameters;
}

export function formatCaseParameterLines(parameters: string | null, context: ReportingContext): readonly string[] {
    if (parameters === null) {
        return [];
    }

    return withFailureArtifactContext(
        context.failureArtifacts ?? currentFailureArtifactPolicy(),
        function renderBoundedParameters() {
            const lines = truncateRenderedValue(renderParameterIdentity(parameters)).split('\n');
            return [
                'Parameters',
                ...lines.map(function indentParameter(line) {
                    return `  ${line}`;
                })
            ];
        },
        null
    );
}

function formatPropertySegment(segment: PropertySegment): string {
    const key = keyText(segment.key);

    return /^[A-Za-z_$][\w$]*$/u.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`;
}

function formatKeyedSegment(segment: KeyedSegment): string {
    if (segment.kind === 'set-value') {
        return `[set ${formatSerializedValue(segment.value)}]`;
    }

    if (segment.kind === 'map-key') {
        return `[map key ${formatSerializedValue(segment.key)}]`;
    }

    if (segment.kind === 'map-value') {
        return `[map value ${formatSerializedValue(segment.key)}]`;
    }

    return formatPropertySegment(segment);
}

function formatSegment(segment: DiffPathSegment): string {
    if (segment.kind === 'index') {
        return `[${segment.index}]`;
    }

    return segment.kind === 'byte' ? `[byte ${segment.offset}]` : formatKeyedSegment(segment);
}

function formatPath(path: readonly DiffPathSegment[]): string {
    return path.map(formatSegment).join('');
}

function formatSerializedValueLines(label: 'actual' | 'expected', value: SerializedValue): readonly string[] {
    return [ `${label}: ${truncateRenderedValue(formatSerializedValue(value))}` ];
}

function formatObjectOperation(operation: ObjectDiffOperation): string {
    if (operation.operation === 'replace') {
        return `replace ${formatPath(operation.path)}: expected ${formatSerializedValue(operation.from)}, actual ${
            formatSerializedValue(operation.to)
        }`;
    }

    if (operation.operation === 'add') {
        return `add ${formatPath(operation.path)}: ${formatSerializedValue(operation.value)}`;
    }

    if (operation.operation === 'remove') {
        return `remove ${formatPath(operation.path)}: ${formatSerializedValue(operation.value)}`;
    }

    return `missing ${formatPath(operation.path)}: ${formatSerializedValue(operation.value)}`;
}

function formatArrayOperation(operation: ArrayDiffOperation): string {
    if (operation.operation === 'missing-index') {
        return `missing [${operation.index}]: ${formatSerializedValue(operation.value)}`;
    }

    if (operation.operation === 'missing-member') {
        return `missing array member: ${formatSerializedValue(operation.value)}`;
    }

    return formatObjectOperation(operation);
}

function formatMapOperation(operation: MapDiffOperation): string {
    if (operation.operation === 'missing-entry') {
        return `missing map entry ${formatSerializedValue(operation.key)}: ${formatSerializedValue(operation.value)}`;
    }

    return formatObjectOperation(operation);
}

function formatSetOperation(operation: SetDiffOperation): string {
    if (operation.operation === 'missing-member') {
        return `missing set member: ${formatSerializedValue(operation.value)}`;
    }

    return formatObjectOperation(operation);
}

function formatValueDiff(diff: Extract<Diff, { readonly kind: 'value'; }>): readonly string[] {
    return [
        ...formatSerializedValueLines('expected', diff.expected),
        ...formatSerializedValueLines('actual', diff.actual)
    ];
}

function formatStringDiff(diff: Extract<Diff, { readonly kind: 'string'; }>): readonly string[] {
    return diff.hunks.flatMap(function formatHunk(hunk) {
        return [
            `string hunk expected ${hunk.expectedStart}, actual ${hunk.actualStart}`,
            ...hunk.removed.map(function removed(line) {
                return `- ${line}`;
            }),
            ...hunk.added.map(function added(line) {
                return `+ ${line}`;
            })
        ];
    });
}

function formatBinaryDiff(diff: Extract<Diff, { readonly kind: 'binary'; }>): readonly string[] {
    const expectedSummary = `expected ${diff.expectedSize} bytes ${diff.expectedHash}`;
    const actualSummary = `actual ${diff.actualSize} bytes ${diff.actualHash}`;
    const header = `binary differs: ${expectedSummary}, ${actualSummary}`;

    return [
        header,
        ...diff.ranges.map(function formatRange(range) {
            return `byte ${range.offset}: expected [${range.expected.join(', ')}], actual [${range.actual.join(', ')}]`;
        })
    ];
}

type NonScalarDiff = Exclude<CompleteDiff, { readonly kind: 'string' | 'value'; }>;

function formatNonScalarDiff(diff: NonScalarDiff): readonly string[] {
    if (diff.kind === 'object') {
        return diff.operations.map(formatObjectOperation);
    }

    if (diff.kind === 'array') {
        return diff.operations.map(formatArrayOperation);
    }

    if (diff.kind === 'map') {
        return diff.operations.map(formatMapOperation);
    }

    if (diff.kind === 'set') {
        return diff.operations.map(formatSetOperation);
    }

    return formatBinaryDiff(diff);
}

export function formatDiff(diff: Diff): readonly string[] {
    if (diff.kind === 'partial') {
        return [
            ...(diff.preview === null ? [] : formatDiff(diff.preview)),
            `... serialization omitted (${diff.omission.reason})`
        ];
    }
    if (diff.kind === 'value') {
        return formatValueDiff(diff);
    }

    if (diff.kind === 'string') {
        return formatStringDiff(diff);
    }

    return formatNonScalarDiff(diff);
}

function failedCheckDetailLines(check: FailedCheck): readonly string[] {
    if (check.kind === 'foreign') {
        return [
            `foreign assertion: ${check.label}`,
            `${check.error.name}: ${check.error.message}`
        ];
    }

    return check.diff === null
        ? [
            ...formatSerializedValueLines('expected', check.expected),
            ...formatSerializedValueLines('actual', check.actual)
        ]
        : truncateRenderedValue(formatDiff(check.diff).join('\n')).split('\n');
}

function formatFailedCheck(check: FailedCheck, context: ReportingContext): readonly string[] {
    const path = formatPath(check.path);
    const sourceLocations = formatAssertionSourceLocations(check.sourceLocations, context);
    const detailLines = failedCheckDetailLines(check);
    const childLines = check.kind === 'composite'
        ? check.children.flatMap(function formatChild(child, index) {
            return [
                `child check ${index + 1}`,
                ...formatFailedCheck(child, context).map(function indentChild(line) {
                    return `  ${line}`;
                })
            ];
        })
        : [];

    return [
        check.summary,
        ...path.length === 0 ? [] : [ `path: ${path}` ],
        ...sourceLocations.primary === null ? [] : [ `source: ${sourceLocations.primary}` ],
        ...sourceLocations.details.map(function formatLocationDetail(detail) {
            return `  ${detail}`;
        }),
        ...detailLines,
        ...childLines
    ];
}

function formatTestContractFailure(
    failure: Extract<TestFailure, { readonly kind: 'test-contract'; }>
): readonly string[] {
    return [
        `${failure.summary} (${failure.code})`,
        `expected: ${failure.expected}`,
        `actual: ${truncateRenderedValue(String(failure.actual))}`
    ];
}

function formatBodyErrorFailure(
    failure: Extract<TestFailure, { readonly kind: 'body-error' | 'cleanup-error'; }>
): readonly string[] {
    const stackLines = failure.error.stack === null
        ? []
        : truncateRenderedValue(failure.error.stack).split('\n').map(function dimStackLine(line) {
            return colors.dim(line);
        });

    return [
        `${failure.error.name}: ${failure.error.message}`,
        ...stackLines
    ];
}

function formatAssertionFailure(
    failure: Extract<TestFailure, { readonly kind: 'assertion'; }>,
    context: ReportingContext
): readonly string[] {
    return failure.checks.flatMap(function formatCheck(check, index) {
        const prefix = failure.checks.length === 1 ? [] : [ `check ${index + 1}` ];

        return [ ...prefix, ...formatFailedCheck(check, context) ];
    });
}

function formatTimeoutFailure(failure: Extract<TestFailure, { readonly kind: 'timeout'; }>): readonly string[] {
    return [
        `Timed out after ${failure.deadlineMilliseconds} ms.`,
        `elapsed: ${failure.elapsedMilliseconds} ms`
    ];
}

function renderResourceFailure(
    failure: Extract<TestFailure, { readonly kind: 'resource-check'; }>,
    context: ReportingContext
): readonly string[] {
    return failure.failures.flatMap(function renderFinding(finding) {
        const target = finding.target === null ? '' : ` (${finding.target})`;
        return [ failure.resource + target, ...formatFailedCheck(finding.check, context) ];
    });
}
function renderFailure(
    failure: Exclude<TestFailure, { readonly kind: 'resource-check'; }>,
    context: ReportingContext
): readonly string[] {
    if (failure.kind === 'assertion') {
        return formatAssertionFailure(failure, context);
    }

    if (failure.kind === 'body-error' || failure.kind === 'cleanup-error') {
        return formatBodyErrorFailure(failure);
    }

    if (failure.kind === 'timeout') {
        return formatTimeoutFailure(failure);
    }

    if (failure.kind === 'hedged-duplicate-conflict') {
        return [ failure.summary ];
    }

    return formatTestContractFailure(failure);
}

export function formatFailure(failure: TestFailure, context: ReportingContext): readonly string[] {
    return withFailureArtifactContext(
        context.failureArtifacts ?? currentFailureArtifactPolicy(),
        function renderBoundedFailure() {
            return failure.kind === 'resource-check'
                ? renderResourceFailure(failure, context)
                : renderFailure(failure, context);
        },
        null
    );
}
