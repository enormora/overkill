import { workIdentityKey } from '../test-backbone/identity.ts';
import { artifactsForAttempt } from '../engine/run-artifact.ts';
import type { RunResult, FailureFollowUp } from '../engine/run-result.ts';

function quoteShellOperand(value: string): string {
    const quotedOperand = value.replaceAll("'", String.raw`'\''`);
    return `'${quotedOperand}'`;
}

type FollowUpCommand = Exclude<FailureFollowUp['action'], { readonly kind: 'unavailable'; }>;

function followUpTarget(action: FollowUpCommand): readonly string[] {
    if (action.kind === 'replay-witness') {
        return [ 'replay-witness', quoteShellOperand(action.path) ];
    }
    return [
        ...action.command === 'bench' ? [ 'bench', 'run' ] : [ 'run' ],
        quoteShellOperand(action.file),
        '--filter',
        quoteShellOperand(action.filter),
        ...action.runtimes.flatMap(function runtime(selector) {
            return [ '--runtime', quoteShellOperand(selector) ];
        }),
        '--seed',
        quoteShellOperand(action.seed)
    ];
}

function followUpCommandLine(action: FollowUpCommand): string {
    return [
        'overkill',
        ...followUpTarget(action),
        '--config',
        quoteShellOperand(action.configPath),
        '--profile',
        quoteShellOperand(action.profile),
        ...action.diagnosticVolume === 'unbounded' ? [ '--unbounded-diagnostics' ] : []
    ]
        .join(' ');
}

export function failureFollowUpLines(entries: readonly FailureFollowUp[] | undefined): readonly string[] {
    return (entries ?? []).flatMap(function render({ workId, action }) {
        const label = workIdentityKey(workId);
        if (action.kind === 'unavailable') {
            return action.scope === null ? [] : `Rerun unavailable for ${label}: selector matches ${action.scope}`;
        }
        const kind = action.kind === 'replay-witness' ? 'Replay retained input' : 'Rerun work';
        return `${kind} ${label} (POSIX sh): cd ${quoteShellOperand(action.cwd)} && ${followUpCommandLine(action)}`;
    });
}

const artifactReferenceLimit = 3;

function artifactLocation(artifact: RunResult['artifacts'][number]): string {
    const { payload } = artifact;
    if (payload.kind === 'worker-crash' && payload.coreDumpPath !== null) {
        return ` ${JSON.stringify(payload.coreDumpPath)}`;
    }
    if (payload.kind !== 'runtime-attachment') {
        return '';
    }
    const name = JSON.stringify(payload.name);
    const { content } = payload;
    if (content.kind === 'file') {
        return ` ${name} ${JSON.stringify(content.path)} (${content.completion.kind})`;
    }
    return content.kind === 'omitted' ? ` ${name} (omitted: ${content.reason})` : ` ${name}`;
}

export function failureArtifactReferenceLines(result: RunResult): readonly string[] {
    return result.perTest.flatMap(function references(test) {
        if (test.verdict !== 'fail') {
            return [];
        }
        const artifacts = test.attempts.flatMap(function attemptArtifacts(attempt) {
            return attempt.verdict === 'pass' || attempt.verdict === 'skip'
                ? []
                : artifactsForAttempt(result.artifacts, test.workId, attempt.attempt);
        });
        const label = workIdentityKey(test.workId);
        const lines = artifacts.slice(0, artifactReferenceLimit).map(function reference(artifact) {
            const { id } = artifact;
            return `artifact ${label} attempt ${id.attempt?.index}: ${id.subtype}${artifactLocation(artifact)}`;
        });
        const omitted = artifacts.length - lines.length;
        return omitted === 0 ? lines : [ ...lines, `${omitted} artifact references omitted for ${label}` ];
    });
}
