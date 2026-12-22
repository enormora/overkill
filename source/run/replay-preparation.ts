import { bindReplayEngine } from './replay-engine.ts';
import { selectReplayProject } from './replay-project.ts';
import { bindReplayProfile } from './replay-profile-binding.ts';
import { rebaseCompilerReplayFacts } from './replay-compiler-facts.ts';
import { rebaseReplayImplementations } from './replay-implementation-catalog.ts';
import { propertyWitnessCommand } from './witness-replay-preparation.ts';
import { readRecordedReplay } from './replay-record.ts';
import type { PreparedReplay, ReplayContext, ReplayRunCommand } from './replay-types.ts';
import type { RunSelection, WorkId } from './run-types.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';

function recordedSelection(identities: readonly WorkId[]): RunSelection {
    const [ first, ...rest ] = identities;
    if (first === undefined) {
        return { kind: 'none' };
    }
    return {
        kind: 'filter',
        filter: {
            kind: 'any',
            filters: [
                { kind: 'work-id', id: first },
                ...rest.map(function identity(id) {
                    return { kind: 'work-id' as const, id };
                })
            ]
        }
    };
}
export async function prepareRecordedReplay(
    input: ReplayContext & ReplayRunCommand,
    dependencies: RunOrchestratorDependencies
): Promise<PreparedReplay> {
    const config = await dependencies.resolveStoredConfig(input.cwd, input.config, 'read');
    const record = await readRecordedReplay({ ...input, config }, dependencies);
    const cwd = await selectReplayProject({ ...input, config }, record, config.runtimeStateDir);
    const engine = await bindReplayEngine(record, cwd);
    const profileName = record.request.profile;
    const profile = await bindReplayProfile(record, input.config.profiles[profileName], cwd);
    const implementations = rebaseReplayImplementations(record.facts.implementations, cwd);
    const family = rebaseCompilerReplayFacts(record, cwd);
    return {
        replay: {
            kind: 'record',
            record: {
                ...record,
                facts: { ...record.facts, implementations, family },
                replayPlan: {
                    ...record.replayPlan,
                    implementations,
                    family: family === null || record.replayPlan.family === null
                        ? record.replayPlan.family
                        : { ...record.replayPlan.family, facts: family }
                }
            }
        },
        command: {
            ...propertyWitnessCommand(record.replayWitness),
            cwd,
            engine,
            config: {
                ...config,
                loader: record.loader,
                profiles: { ...input.config.profiles, [profileName]: profile }
            },
            request: {
                ...record.request,
                debug: input.debug,
                diagnosticVolume: input.diagnosticVolume ?? record.request.diagnosticVolume,
                baselineUpdateMode: 'none',
                seed: { value: BigInt(record.seed) },
                record: true,
                recordForMerge: false,
                lastFailed: false,
                selection: recordedSelection(record.identities)
            }
        }
    };
}
