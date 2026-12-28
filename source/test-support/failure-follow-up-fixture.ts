import { createDefaultWorkId, type WorkId } from '../test-backbone/identity.ts';
import { defaultPropertyPolicy } from '../engine/property-policy.ts';
import type { RunResult, FailureFollowUp, FailureRerun } from '../engine/run-result.ts';
import type { RuntimeAttachmentArtifact } from '../test-backbone/runtime-attachment.ts';
import type { FollowUpFiles } from '../run/follow-up-files.ts';
import type { RunCollectionSource, RunRequest, ResolvedRun } from '../run/run-types.ts';
import { propertyCorpusEntry } from './property-corpus.ts';
import { runResultFactory } from './run-result-factory.ts';
import { createCollectedPlan, workerPoolResolvedRun } from './worker-pool-placement.ts';

const followUpProject = '/project';
const followUpFile = '/project/laws.ts';
const followUpConfig = '/project/overkill.config.ts';
const followUpWitnessPath = '/project/witness.json';
export const followUpWork = createDefaultWorkId(propertyCorpusEntry.case);

export const followUpRerun: FailureRerun = {
    kind: 'rerun',
    command: 'run',
    cwd: followUpProject,
    configPath: followUpConfig,
    diagnosticVolume: 'bounded',
    profile: 'integration',
    file: followUpFile,
    filter: 'title="law"',
    runtimes: [],
    seed: '42'
};

export const followUpSource: RunCollectionSource = {
    kind: 'configured-source',
    source: {
        kind: 'config-file',
        request: { cwd: followUpProject, configPath: followUpConfig },
        resolvedPath: followUpConfig
    }
};

export function witnessArtifact(
    content: RuntimeAttachmentArtifact['payload']['content'],
    work: WorkId
): RuntimeAttachmentArtifact {
    return {
        id: {
            scope: { kind: 'case', case: work.case, activeCases: [ work.case ], confidence: 'active-case' },
            attempt: { index: 0 },
            runtimes: work.runtimes,
            familyVariant: work.familyVariant,
            workload: work.workload,
            sequence: 0,
            subtype: 'witness'
        },
        source: 'native',
        payload: {
            kind: 'runtime-attachment',
            name: 'property-witness',
            mediaType: 'application/json',
            producer: { kind: 'case' },
            capturedAtMicroseconds: 0,
            capture: 'opt-in',
            content
        }
    };
}

type FileAttachment = Extract<RuntimeAttachmentArtifact['payload']['content'], { readonly kind: 'file'; }>;

export const completeWitness: FileAttachment = {
    kind: 'file',
    path: 'witness.json',
    byteLength: 42,
    completion: { kind: 'complete' }
};
export const followUpArtifact = witnessArtifact(completeWitness, followUpWork);

export const replayFollowUp: FailureFollowUp = {
    workId: followUpWork,
    attempt: { index: 0 },
    action: {
        kind: 'replay-witness',
        cwd: followUpProject,
        configPath: followUpConfig,
        diagnosticVolume: 'bounded',
        profile: 'integration',
        artifact: followUpArtifact.id,
        path: followUpWitnessPath,
        fallback: followUpRerun
    }
};

export function followUpResult(work: WorkId, artifacts: RunResult['artifacts']): RunResult {
    return runResultFactory.build({
        artifacts,
        perTest: [ { id: work.case, workId: work, verdict: 'fail', outcome: { kind: 'fail' } } ]
    });
}

export function followUpRun(work: readonly WorkId[], request: Partial<RunRequest>): ResolvedRun {
    const plan = createCollectedPlan();
    const [ sample ] = plan.files[0]?.cases ?? [];
    if (sample === undefined) {
        throw new Error('Expected collected cases in the run fixture.');
    }
    const files = Array.from(
        Map.groupBy(work, function byFile(id) {
            return id.case.file ?? 'virtual.ts';
        }),
        function collectedFile([ file, ids ]) {
            return {
                file,
                cases: ids.map(function collectedCase(id) {
                    return {
                        ...sample,
                        workId: id,
                        title: id.case.title,
                        params: id.case.params,
                        suitePath: id.case.suite.map(function suite(title) {
                            return { title, definitionLocations: [ { kind: 'unknown' as const } ] as const };
                        }),
                        property: {
                            definition: {
                                kind: 'property' as const,
                                settingsDeclarations: [ { kind: 'profile-default' } ] as const
                            },
                            policy: defaultPropertyPolicy
                        }
                    };
                })
            };
        }
    );
    const run = workerPoolResolvedRun({ ...plan, files: files.slice(0, 1), discoveredFiles: files });
    return {
        ...run,
        cwd: followUpProject,
        facts: {
            ...run.facts,
            environment: { ...run.facts.environment, projectRoot: followUpProject },
            reproducibility: { ...run.facts.reproducibility, seed: '42' }
        },
        request: { ...run.request, ...request }
    };
}

type FixtureFile = 'config' | 'directory' | 'source' | 'witness';

export function followUpFiles(present: readonly FixtureFile[], witness: unknown, size: number): FollowUpFiles {
    const paths = new Map<string, FixtureFile>(
        [
            [ followUpConfig, 'config' ],
            [ followUpFile, 'source' ],
            [ followUpWitnessPath, 'witness' ],
            [ followUpProject, 'directory' ]
        ] as const
    );
    return {
        async stat(file) {
            const kind = paths.get(file);
            return kind !== undefined && present.includes(kind)
                ? {
                    size,
                    isFile() {
                        return kind !== 'directory';
                    },
                    isDirectory() {
                        return kind === 'directory';
                    }
                }
                : null;
        },
        async read(file) {
            if (file !== followUpWitnessPath) {
                throw new Error('Expected only the witness payload to be read.');
            }
            return witness;
        }
    };
}
