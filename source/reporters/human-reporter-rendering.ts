import figures from 'figures';
import colors from 'yoctocolors';
import { formatCaseLabel, workIdentityKey, type RuntimeId, type WorkloadId } from '../engine/identity.ts';
import { workloadLabel } from '../engine/workload-label.ts';
import { formatDefinitionLocations, type ReportingContext } from '../engine/reporting-context.ts';
import {
    isTestDebugArtifact,
    type RunReport,
    type RunResult,
    type RunnerError,
    type RunArtifact
} from '../engine/run-result.ts';
import { failureFollowUpLines } from './failure-follow-up-rendering.ts';
import { lifetimeResourceCheckLines } from './resource-check-rendering.ts';
import { formatPropertyDiagnostics } from './failure-summary.ts';
import { formatCaseParameterLines, formatFailure, formatFailureLocation } from './line-failure-rendering.ts';

const microsecondsPerMillisecond = 1000;
function debugHeapDelta(growth: number | null): string {
    if (growth === null) {
        return 'heap unavailable';
    }
    const sign = growth >= 0 ? '+' : '';
    return `${sign + growth.toString()} B heap (thread)`;
}
export function formatDebugSummary(artifacts: readonly RunArtifact[]): string {
    const artifact = artifacts.find(isTestDebugArtifact);
    if (artifact === undefined) {
        return '';
    }
    const { payload } = artifact;
    return ` [debug: ${
        Math.round(payload.durationMicroseconds / microsecondsPerMillisecond)
    } ms wall, ${payload.timeline.length} entries, ${debugHeapDelta(payload.stats.heapGrowthBytes)}]`;
}

const colorPalette = [
    colors.cyan,
    colors.green,
    colors.magenta,
    colors.yellow,
    colors.blue
] as const;
type ColorFormatter = (value: string) => string;

export type HumanReporterFormatOptions = {
    readonly color: boolean;
    readonly wrap: boolean;
};

export type ProblemDetailOptions = {
    readonly verbose: boolean;
};

type KnownOutcomeProblemInput = {
    readonly heading: string;
    readonly options: ProblemDetailOptions;
    readonly outcome: NonNullable<RunResult['perTest'][number]['outcome']>;
    readonly result: RunResult;
    readonly testResult: RunResult['perTest'][number];
};

function executedCount(result: RunResult): number {
    const { summary } = result;

    return summary.passed + summary.failed + summary.skipped + summary.inconclusive +
        summary.processExhausted + summary.crashed + summary.runtimePolicy;
}

function retriedCount(result: RunResult): number {
    return result
        .perTest
        .filter(function wasRetried(testResult) {
            return testResult.retried !== null;
        })
        .length;
}

function formatRetrySummary(result: RunResult): string {
    const retried = retriedCount(result);
    return retried === 0 ? '' : `, ${retried} retried`;
}

export function formatCountSummary(result: RunResult): string {
    const { summary } = result;
    const outcomes = [
        `${summary.passed} pass`,
        `${summary.failed} fail`,
        `${summary.skipped} skip`,
        ...summary.inconclusive === 0 ? [] : [ `${summary.inconclusive} inconclusive` ],
        ...summary.processExhausted === 0 ? [] : [ `${summary.processExhausted} process-exhausted` ],
        ...summary.runtimePolicy === 0 ? [] : [ `${summary.runtimePolicy} runtime-policy` ],
        ...summary.crashed === 0 ? [] : [ `${summary.crashed} crash` ]
    ]
        .join(', ');
    const orphanSummary = result.orphans.length === 0 ? '' : `, ${result.orphans.length} orphaned`;
    return `${summary.discovered} discovered, ${summary.planned} planned, ${executedCount(result)} executed ` +
        `(${outcomes})${orphanSummary}${formatRetrySummary(result)}`;
}

export function formatLineVerdicts(result: RunResult): readonly string[] {
    const { summary } = result;
    const counts = {
        failed: summary.failed,
        passed: summary.passed,
        skipped: summary.skipped,
        inconclusive: summary.inconclusive,
        'process exhausted': summary.processExhausted,
        'runtime policy': summary.runtimePolicy,
        crashed: summary.crashed,
        orphaned: result.orphans.length,
        retried: retriedCount(result)
    };
    return Object.entries(counts).flatMap(function formatNonzeroCount([ label, count ]) {
        return count === 0 ? [] : [ `${count.toLocaleString('en-US')} ${label}` ];
    });
}

export function formatLineExecutionCounts(result: RunResult): string {
    const { discovered, planned } = result.summary;
    const executed = executedCount(result);
    if (executed === planned && planned === discovered) {
        return `${executed.toLocaleString('en-US')} executed`;
    }

    return [
        `${executed.toLocaleString('en-US')} executed`,
        `${planned.toLocaleString('en-US')} planned`,
        `${discovered.toLocaleString('en-US')} discovered`
    ]
        .join(' · ');
}

function hashText(value: string): number {
    let hash = 0;

    for (const character of value) {
        hash += character.codePointAt(0) ?? 0;
    }

    return hash;
}

function paletteColor(value: string): ColorFormatter {
    return colorPalette[hashText(value) % colorPalette.length] ?? colors.cyan;
}

function formatColoredLabel(value: string, options: HumanReporterFormatOptions): string {
    if (!options.color) {
        return value;
    }

    return paletteColor(value)(value);
}

function runtimeBaseLabel(runtime: RuntimeId): string {
    if (runtime.variantId !== null) {
        return `${runtime.name}:${runtime.variantId}`;
    }

    const dimensions = Object
        .entries(runtime.dimensions)
        .toSorted(function compareDimension([ left ], [ right ]) {
            return left.localeCompare(right);
        })
        .map(function formatDimension([ key, value ]) {
            return `${key}=${value}`;
        });

    return dimensions.length === 0 ? runtime.name : `${runtime.name}:${dimensions.join(',')}`;
}

function runtimeLabel(runtime: RuntimeId): string {
    const base = runtimeBaseLabel(runtime);
    const scenarios = Object
        .entries(runtime.scenarios)
        .toSorted(function compareScenario([ left ], [ right ]) {
            return left.localeCompare(right);
        })
        .map(function formatScenario([ key, value ]) {
            return `scenario.${key}=${value}`;
        });

    if (scenarios.length === 0) {
        return base;
    }

    return `${base}${base.includes(':') ? ',' : ':'}${scenarios.join(',')}`;
}

function runtimePrefixes(runtimes: readonly RuntimeId[], options: HumanReporterFormatOptions): string {
    return runtimes
        .map(function formatRuntime(runtime) {
            const label = runtimeLabel(runtime);

            return `[${formatColoredLabel(label, options)}]`;
        })
        .join(' ');
}

function suiteLabel(path: string, topLevel: string, options: HumanReporterFormatOptions): string {
    if (!options.color) {
        return path;
    }

    return `${paletteColor(topLevel)(topLevel)}${path.slice(topLevel.length)}`;
}

function suitePrefix(suite: readonly string[], options: HumanReporterFormatOptions): string {
    if (suite.length === 0) {
        return '';
    }

    const path = suite.join(' > ');
    const topLevel = suite[0] ?? path;
    const label = suiteLabel(path, topLevel, options);

    return `[${label}]`;
}

export function contextPrefix(
    runtimes: readonly RuntimeId[],
    workload: WorkloadId | null,
    suite: readonly string[],
    options: HumanReporterFormatOptions
): string {
    return [ runtimePrefixes(runtimes, options), workloadLabel(workload).trimStart(), suitePrefix(suite, options) ]
        .filter(function present(value) {
            return value.length > 0;
        })
        .join(' ');
}

function formatRunnerError(error: RunnerError): readonly string[] {
    const attribution = error.attributedTo === null ? [] : [
        `test: ${formatCaseLabel(error.attributedTo)}${workloadLabel(error.attributedToWork?.workload ?? null)}`
    ];
    const diagnostics = error.diagnostics.map(function formatDiagnostic(diagnostic) {
        return `${diagnostic.label}: ${diagnostic.value}`;
    });

    return [
        `Runner error: ${error.message}`,
        `type: ${error.subtype}`,
        ...attribution,
        ...diagnostics
    ];
}

function artifactWorkKey(artifact: RunArtifact): string | null {
    return artifact.id.scope.kind === 'case'
        ? workIdentityKey({
            familyVariant: artifact.id.familyVariant,
            case: artifact.id.scope.case,
            runtimes: artifact.id.runtimes,
            workload: artifact.id.workload
        })
        : null;
}
function caseArtifacts(result: RunResult, testResult: RunResult['perTest'][number]): readonly RunArtifact[] {
    const key = workIdentityKey(testResult.workId);
    return result.artifacts.filter(function artifactForWork(artifact) {
        return artifactWorkKey(artifact) === key;
    });
}

function unreportedArtifacts(result: RunResult): readonly RunArtifact[] {
    const reportedWork = new Set<string | null>(result.perTest.map(function work(entry) {
        return workIdentityKey(entry.workId);
    }));
    return result.artifacts.filter(function missingCaseResult(artifact) {
        return !reportedWork.has(artifactWorkKey(artifact));
    });
}

type RuntimeAttachmentPayload = Extract<RunArtifact['payload'], { readonly kind: 'runtime-attachment'; }>;
function attachmentProducerLabel(payload: RuntimeAttachmentPayload): string {
    return payload.capture === 'automatic' && payload.producer.kind === 'resource' ? ` [${payload.producer.name}]` : '';
}
function attachmentCompleteness(content: RuntimeAttachmentPayload['content']): string {
    if (content.kind === 'omitted' || content.kind === 'json' || content.completion.kind === 'complete') {
        return '';
    }
    return ` ${content.completion.kind} (${content.completion.reason})`;
}
function attachmentLines(
    payload: Extract<RunArtifact['payload'], { readonly kind: 'runtime-attachment'; }>,
    subtype: RunArtifact['id']['subtype']
): readonly string[] {
    const { content, mediaType, name } = payload;
    const producer = attachmentProducerLabel(payload);
    const label = subtype === 'witness' ? 'witness' : 'attachment';
    if (content.kind === 'omitted') {
        return [ `${label} "${name}"${producer} (${mediaType}): omitted (${content.reason})` ];
    }
    const location = content.kind === 'file' ? ` ${content.path}` : '';
    const completeness = attachmentCompleteness(content);
    return [ `${label} "${name}"${producer} (${mediaType}, ${content.byteLength} bytes):${location}${completeness}` ];
}

function artifactLines(artifact: RunArtifact): readonly string[] {
    if (artifact.payload.kind === 'runtime-attachment') {
        return attachmentLines(artifact.payload, artifact.id.subtype);
    }
    if (artifact.payload.kind !== 'captured-output') {
        return [];
    }

    const suffix = artifact.payload.truncated ? ' truncated' : '';
    const header = `${artifact.payload.stream}${suffix}:`;
    const textLines = artifact.payload.text.length === 0
        ? []
        : artifact.payload.text.replace(/\n$/u, '').split('\n');

    return [ header, ...textLines ];
}

function indentDetail(line: string): string {
    return line.length === 0 ? line : `  ${line}`;
}

function unreportedArtifactLines(artifact: RunArtifact): readonly string[] {
    const details = artifactLines(artifact);
    if (artifact.id.scope.kind === 'run' || details.length === 0) {
        return details;
    }
    const runtimes = artifact.id.runtimes.map(runtimeLabel).join(', ');
    const suffix = runtimes === '' ? '' : ` [${runtimes}]`;
    return [
        `${formatCaseLabel(artifact.id.scope.case)}${suffix}${workloadLabel(artifact.id.workload)}`,
        ...details.map(indentDetail)
    ];
}
function caseArtifactDetails(result: RunResult, testResult: RunResult['perTest'][number]): readonly string[] {
    return caseArtifacts(result, testResult).flatMap(function detail(artifact) {
        const details = artifactLines(artifact);
        const attempt = artifact.id.attempt?.index;
        const previousAttempt = attempt !== undefined && attempt !== testResult.attempts.at(-1)?.attempt.index;
        return previousAttempt && details.length > 0
            ? [ `  attempt ${attempt} evidence`, ...details.map(indentDetail) ]
            : details.map(indentDetail);
    });
}

function parameterDetails(parameters: string | null, context: ReportingContext): readonly string[] {
    const lines = formatCaseParameterLines(parameters, context);
    return lines.length === 0 ? [] : [ '', ...lines.map(indentDetail) ];
}

function failedTestLines(
    result: RunResult,
    testResult: RunResult['perTest'][number],
    context: ReportingContext
): readonly string[] {
    const failures = testResult.outcome?.kind === 'fail' ? testResult.outcome.failures : [];
    const location = formatFailureLocation(failures[0], testResult.definitionLocations, context) ?? testResult.id.file;
    const title = [ ...testResult.id.suite, testResult.id.title ].join(' › ');
    const details = failures.flatMap(function failureDetails(failure) {
        return formatFailure(failure, context).filter(function isAdditionalDetail(line) {
            return line !== `source: ${location}`;
        });
    });

    return [
        `${colors.red(figures.cross)} ${title}${workloadLabel(testResult.workId.workload)}`,
        ...location === null ? [] : [ indentDetail(location) ],
        '',
        ...details.length === 0 ? [ indentDetail(testResult.verdict) ] : details.map(indentDetail),
        ...parameterDetails(testResult.id.params, context),
        ...caseArtifactDetails(result, testResult)
    ];
}

function passedArtifactLines(
    result: RunResult,
    testResult: RunResult['perTest'][number],
    heading: string
): readonly string[] {
    return caseArtifacts(result, testResult).flatMap(function formatArtifact(artifact) {
        return [
            heading,
            ...artifactLines(artifact).map(indentDetail)
        ];
    });
}

function testProblemHeading(testResult: RunResult['perTest'][number], context: ReportingContext): string {
    const location = formatDefinitionLocations(testResult.definitionLocations, context).primary;
    const locationText = location === null ? '' : ` (${location})`;

    return `${formatCaseLabel(testResult.id)}${workloadLabel(testResult.workId.workload)}${locationText}`;
}

function knownOutcomeProblemLines(input: KnownOutcomeProblemInput): readonly string[] {
    const { heading, options, outcome, result, testResult } = input;

    if (outcome.kind === 'inconclusive') {
        return [ heading, `  ${outcome.reason}`, ...caseArtifactDetails(result, testResult) ];
    }

    if (options.verbose && outcome.kind === 'pass') {
        return passedArtifactLines(result, testResult, heading);
    }

    return [];
}

function testProblemLines(
    result: RunResult,
    testResult: RunResult['perTest'][number],
    context: ReportingContext,
    options: ProblemDetailOptions
): readonly string[] {
    const { outcome } = testResult;

    if (outcome === null || outcome.kind === 'fail') {
        return failedTestLines(result, testResult, context);
    }

    const heading = testProblemHeading(testResult, context);
    return knownOutcomeProblemLines({ heading, options, outcome, result, testResult });
}

function problemTestResult(testResult: RunResult['perTest'][number], verbose: boolean): boolean {
    const { outcome } = testResult;

    if (outcome === null) {
        return true;
    }

    if (outcome.kind === 'fail' || outcome.kind === 'inconclusive') {
        return true;
    }

    return verbose && outcome.kind === 'pass';
}

export function problemLines(
    result: RunResult,
    context: ReportingContext,
    options: ProblemDetailOptions
): readonly string[] {
    const testLines = result
        .perTest
        .filter(function isProblem(testResult) {
            return problemTestResult(testResult, options.verbose);
        })
        .flatMap(function formatProblem(testResult) {
            return Array.from(testProblemLines(result, testResult, context, options));
        });
    const runnerErrorLines = result.runnerErrors.flatMap(formatRunnerError);
    const runArtifactLines = result.status === 'failed'
        ? unreportedArtifacts(result).flatMap(unreportedArtifactLines)
        : [];
    const propertyLines = result.perTest.flatMap(function propertyDetails(testResult) {
        return formatPropertyDiagnostics(testResult.property).map(function identifyProperty(line) {
            return `${testResult.id.title}: ${line}`;
        });
    });
    const lines = [
        ...testLines,
        ...lifetimeResourceCheckLines(result, context),
        ...runnerErrorLines,
        ...runArtifactLines
    ];

    return [
        ...propertyLines,
        ...lines.length === 0 ? [] : [
            'Problems',
            ...lines.map(indentDetail)
        ]
    ];
}

export function problemsWithFollowUp(
    report: RunReport,
    context: ReportingContext,
    options: ProblemDetailOptions
): readonly string[] {
    return [ ...problemLines(report.result, context, options), ...failureFollowUpLines(report.failureFollowUp) ];
}
