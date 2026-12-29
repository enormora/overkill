import { workIdentityKey } from '../test-backbone/identity.ts';
import { defaultFailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';
import type { ReportingContext } from '../engine/reporting-context.ts';
import type { CapturedOutputArtifact } from '../engine/run-artifact.ts';
import type { RunArtifact, RunResult } from '../engine/run-result.ts';
import { formatPropertyDiagnostics } from './failure-summary.ts';

const encoder = new TextEncoder();

export function artifactWorkKey(artifact: RunArtifact): string | null {
    return artifact.id.scope.kind === 'case'
        ? workIdentityKey({
            familyVariant: artifact.id.familyVariant,
            case: artifact.id.scope.case,
            runtimes: artifact.id.runtimes,
            workload: artifact.id.workload
        })
        : null;
}

function isCapturedOutput(artifact: RunArtifact): artifact is CapturedOutputArtifact {
    return artifact.payload.kind === 'captured-output';
}

function printablePrefix(artifact: CapturedOutputArtifact, bytes: number): CapturedOutputArtifact {
    const { payload } = artifact;
    const { read, written } = encoder.encodeInto(payload.text, new Uint8Array(bytes));
    return {
        ...artifact,
        payload: { ...payload, byteLength: written, text: payload.text.slice(0, read), truncated: true }
    };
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

export function artifactLines(artifact: RunArtifact): readonly string[] {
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

type PrintedOutput = { readonly print: (artifact: CapturedOutputArtifact) => CapturedOutputArtifact | null; };

function createPrintedOutput(limitBytes: number): PrintedOutput {
    const printedBytes = new Map<string | null, number>();
    const truncatedAttempts = new Set<string>();
    function truncate(artifact: CapturedOutputArtifact, available: number): CapturedOutputArtifact | null {
        const attempt = JSON.stringify([ artifactWorkKey(artifact), artifact.id.attempt?.index ]);
        if (truncatedAttempts.has(attempt)) {
            return null;
        }
        truncatedAttempts.add(attempt);
        return printablePrefix(artifact, available);
    }
    return {
        print(artifact) {
            const work = artifactWorkKey(artifact);
            const printed = printedBytes.get(work) ?? 0;
            const requested = printed + artifact.payload.byteLength;
            printedBytes.set(work, Math.min(requested, limitBytes));
            return requested <= limitBytes ? artifact : truncate(artifact, limitBytes - printed);
        }
    };
}

function limitPrintedOutput(artifacts: readonly RunArtifact[], limitBytes: number): readonly RunArtifact[] {
    const output = createPrintedOutput(limitBytes);
    return artifacts.flatMap(function limitArtifact(artifact) {
        return isCapturedOutput(artifact) ? output.print(artifact) ?? [] : artifact;
    });
}

export function limitResultOutput(result: RunResult, context: ReportingContext): RunResult {
    const { rendering } = context.failureArtifacts ?? defaultFailureArtifactPolicy;
    return { ...result, artifacts: limitPrintedOutput(result.artifacts, rendering.capturedOutputBytes) };
}

export function propertyEvidenceLines(result: RunResult): readonly string[] {
    return result.perTest.flatMap(function propertyDetails(testResult) {
        return formatPropertyDiagnostics(testResult.property).map(function identifyProperty(line) {
            return `${testResult.id.title}: ${line}`;
        });
    });
}
