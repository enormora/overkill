import { currentReplayWire } from './replay-wire.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { validateRecordedFamilyFacts } from './replay-family-validation.ts';
import { validateFrozenFamilyCollection } from './family-resolution.ts';
import type { CollectedFamilyMetadata } from './family-catalog.ts';
import type { RunCollectionSource, ResolvedRun, RunCommand } from './run-types.ts';
import {
    createSupervisedCollectCommand,
    createWorkerPoolCommand,
    type WorkerPoolCommandInput
} from './run-isolated-command.ts';
import type { CollectSupervisedAnalysis } from './supervised-protocol.ts';
import { collectSupervisedRun } from './supervised-run-collection.ts';
import type { collectWorkerPoolRun } from './worker-pool-run.ts';

type FamilyCollectionPolicy = Pick<
    WorkerPoolCommandInput,
    'benchmarkNormalization' | 'files' | 'profile' | 'projectRoot'
>;
export type SelectedAnalysisCollector = CollectSupervisedAnalysis | null;
export type WorkerPoolFamilyCollector = typeof collectWorkerPoolRun;
type FamilyCollectionInput = FamilyCollectionPolicy & {
    readonly collectAnalysis: SelectedAnalysisCollector;
    readonly collectWorkerPoolRun: WorkerPoolFamilyCollector | null;
    readonly command: RunCommand;
    readonly dependencies: RunOrchestratorDependencies;
};

function familySource(family: CollectedFamilyMetadata, cwd: string): RunCollectionSource {
    const { source } = family.definition;
    return source.kind === 'config-file'
        ? {
            kind: 'configured-source',
            source: {
                kind: 'config-file',
                request: { cwd, configPath: source.configPath },
                resolvedPath: source.configPath
            }
        }
        : { kind: 'configured-files' };
}

type FamilyCollectionRequest = FamilyCollectionInput & { readonly signal: Readonly<AbortSignal> | null; };

async function collectSelectedFamily(
    run: ResolvedRun,
    metadata: CollectedFamilyMetadata,
    selection: readonly ResolvedRun['facts']['cases'][number]['workId'][],
    input: FamilyCollectionRequest
): Promise<CollectedFamilyMetadata> {
    const source = familySource(metadata, input.command.cwd);
    const family = { ...metadata.definition, selection };
    const { collectWorkerPoolRun: collectWorkers } = input;
    const isWorkerPoolPlanKind = run.plan.kind === 'worker-pool';
    if (isWorkerPoolPlanKind && collectWorkers === null) {
        throw new TypeError('Expected a worker-pool family collector.');
    }
    const collection = collectWorkers === null
        ? await collectSupervisedRun(
            {
                ...createSupervisedCollectCommand(input.command, input.profile, input.files, {
                    projectRoot: input.projectRoot,
                    source,
                    normalization: input.benchmarkNormalization
                }),
                replay: currentReplayWire(),
                family
            },
            input.dependencies,
            null,
            input.signal
        )
        : await collectWorkers(
            {
                ...createWorkerPoolCommand({
                    projectRoot: input.projectRoot,
                    command: input.command,
                    profile: input.profile,
                    files: input.files,
                    source,
                    definitionLocationCapture: 'enabled',
                    benchmarkNormalization: input.benchmarkNormalization
                }),
                family
            },
            input.dependencies,
            null
        );
    return validateFrozenFamilyCollection(metadata, collection.collectedPlan.family, collection.runnerErrors);
}

async function selectedFamilyMetadata(
    run: ResolvedRun,
    metadata: CollectedFamilyMetadata,
    selection: readonly ResolvedRun['facts']['cases'][number]['workId'][],
    input: FamilyCollectionRequest
): Promise<CollectedFamilyMetadata> {
    const collectAnalysis = run.facts.implementations === null ? input.collectAnalysis : null;
    const actual = collectAnalysis === null
        ? await collectSelectedFamily(run, metadata, selection, input)
        : { ...metadata, facts: { ...metadata.facts, collection: await collectAnalysis(selection) } };
    validateRecordedFamilyFacts(actual.facts);
    return actual;
}

export async function resolveSelectedFamilyFacts(
    run: ResolvedRun,
    input: FamilyCollectionInput,
    signal: Readonly<AbortSignal> | null = null
): Promise<ResolvedRun> {
    if (run.plan.kind === 'local' || run.plan.collectedPlan.family === null) {
        return run;
    }
    const metadata = run.plan.collectedPlan.family;
    const selection = run.facts.cases.map(function work(testCase) {
        return testCase.workId;
    });
    if (selection.length === 0) {
        return run;
    }
    const actual = await selectedFamilyMetadata(run, metadata, selection, { ...input, signal });
    return {
        ...run,
        facts: { ...run.facts, family: actual.facts },
        plan: {
            ...run.plan,
            collectedPlan: { ...run.plan.collectedPlan, family: actual }
        }
    };
}
