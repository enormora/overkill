import path from 'node:path';
import { emptyPropertyCorpus, type PropertyCorpusSnapshot } from '../test-backbone/property-corpus.ts';
import type { RunResult } from '../engine/run-result.ts';
import { runtimeStatePath } from '../config/types.ts';
import { openCurrentRunStorage } from './project-store.ts';
import {
    confirmedWitnesses,
    resultWithCorpusDiagnostics,
    resultWithCorpusWriteFailure
} from './property-corpus-result.ts';
import { hasPropertyReplay } from './run-selection.ts';
import { currentReplayWitness } from './replay-context.ts';
import { readPropertyCorpus, saveManagedPropertyCorpus } from './property-corpus-storage.ts';
import type { ResolvedRun } from './run-types.ts';

function hasSelectedPropertyValue(run: ResolvedRun): boolean {
    const witness = currentReplayWitness();
    if (witness?.kind === 'property') {
        return witness.target.kind === 'property-value';
    }
    return hasPropertyReplay(run.facts) && run.facts.propertyReplay.target.kind === 'property-value';
}
export type PropertyCorpusRuntime = {
    readonly read: typeof readPropertyCorpus;
    readonly save: typeof saveManagedPropertyCorpus;
};
export type PropertyCorpusExecution = {
    readonly resolve: (run: ResolvedRun) => Promise<PropertyCorpusSnapshot>;
    readonly persist: (run: ResolvedRun, result: RunResult) => Promise<RunResult>;
};

export function createPropertyCorpusExecution(runtime: PropertyCorpusRuntime): PropertyCorpusExecution {
    async function resolvedPropertyCorpus(run: ResolvedRun): Promise<PropertyCorpusSnapshot> {
        if (hasSelectedPropertyValue(run)) {
            return emptyPropertyCorpus;
        }
        const profile = run.config.profiles[run.request.profile];
        if (profile?.testFamily !== 'property') {
            return emptyPropertyCorpus;
        }
        return await runtime.read(
            run.facts.environment.projectRoot,
            path.resolve(run.facts.environment.projectRoot, runtimeStatePath(run.config.runtimeStateDir)),
            run.request.profile,
            profile.corpus
        );
    }

    async function writeConfirmedCorpus(run: ResolvedRun, result: RunResult): Promise<RunResult> {
        const profile = run.config.profiles[run.request.profile];
        if (profile?.testFamily !== 'property') {
            return result;
        }
        const diagnostics = await runtime.save(
            {
                directory: path.resolve(
                    run.facts.environment.projectRoot,
                    runtimeStatePath(run.config.runtimeStateDir)
                ),
                profile: run.request.profile,
                policy: profile.corpus,
                entries: confirmedWitnesses(result)
            },
            openCurrentRunStorage(run.config)
        );
        if (diagnostics.length === 0) {
            return result;
        }
        return resultWithCorpusDiagnostics(result, diagnostics);
    }

    async function persistPropertyCorpus(run: ResolvedRun, result: RunResult): Promise<RunResult> {
        if (currentReplayWitness() !== null) {
            return result;
        }
        const profile = run.config.profiles[run.request.profile];
        if (profile?.testFamily !== 'property') {
            return result;
        }
        try {
            return await writeConfirmedCorpus(run, result);
        } catch (error: unknown) {
            return resultWithCorpusWriteFailure(result, error);
        }
    }

    return { resolve: resolvedPropertyCorpus, persist: persistPropertyCorpus };
}
export const { resolve: resolvedPropertyCorpus, persist: persistPropertyCorpus } = createPropertyCorpusExecution({
    read: readPropertyCorpus,
    save: saveManagedPropertyCorpus
});
