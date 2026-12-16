import path from 'node:path';
import { currentRunRecordVersion, priorRunRecordVersion, type RunOrigin } from '../run-record-header.ts';
import { runtimeStatePath } from '../config/types.ts';
import { isPathInside } from './path-containment.ts';
import { currentReplayWitness } from './replay-context.ts';
import type { SingleRunRecord, RunRecordVersions } from './run-record-types.ts';
import type { ResolvedRunInput } from './run-input-resolution.ts';
import { runEngineFacts } from './run-support.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';

export type RunRecordDependencies = {
    readonly history: ReturnType<RunOrchestratorDependencies['createHistoryStorage']>;
    readonly origin: RunOrigin | null;
    readonly detail: 'compact' | 'detailed';
    readonly maintainHistory: () => Promise<readonly string[]>;
    readonly createId: () => string;
    readonly node: RunOrchestratorDependencies['node'];
    readonly store: Pick<RunOrchestratorDependencies['runtimeStateStore'], 'write'>;
    readonly versions: RunRecordVersions;
    readonly wallClock: RunOrchestratorDependencies['wallClock'];
};

export function recordedReplayProfile(profile: ResolvedRunInput['profile']): unknown {
    if (typeof profile.testFamily !== 'string') {
        return {
            kind: 'family',
            family: {
                id: profile.testFamily.id,
                version: profile.testFamily.version,
                module: profile.testFamily.module
            },
            policy: Object.fromEntries(
                Object.entries(profile).filter(function recordedPolicy([ name ]) {
                    return name !== 'reporters' && name !== 'testFamily';
                })
            )
        };
    }
    return Object.fromEntries(
        Object
            .entries(profile)
            .filter(function executionPolicy([ name ]) {
                return name !== 'reporters';
            })
            .map(function serializablePolicy([ name, value ]) {
                if (name !== 'baselines' || profile.testFamily === 'benchmark') {
                    return [ name, value ];
                }
                return [ name, {
                    ...profile.baselines,
                    adapters: profile.baselines.adapters.map(function reference(adapter) {
                        return {
                            id: adapter.id,
                            subtype: adapter.subtype,
                            comparisonContext: adapter.comparisonContext
                        };
                    })
                } ];
            })
    );
}

function locateCollectionDirectory(origin: RunOrigin | null, root: string): string | null {
    if (origin === null || !isPathInside(origin.projectRoot, root)) {
        return null;
    }
    const relative = path.relative(origin.projectRoot, root).split(path.sep).join('/');
    return relative === '' ? '.' : relative;
}

export function initialRecord(
    cwd: string,
    input: Pick<ResolvedRunInput, 'config' | 'engine' | 'profile' | 'projectRoot' | 'request'>,
    dependencies: RunRecordDependencies
): SingleRunRecord {
    if (input.request.seed.value === null) {
        throw new Error('Run recording requires a resolved seed.');
    }

    const seed = input.request.seed.value.toString();
    const startedAt = new Date(dependencies.wallClock.currentUnixEpochMilliseconds);

    return {
        coverage: null,
        collectionDirectory: locateCollectionDirectory(dependencies.origin, input.projectRoot),
        origin: dependencies.origin === null ? null : { ...dependencies.origin, cwd: path.resolve(cwd) },
        cwd,
        engine: runEngineFacts(input.engine),
        environment: {
            node: dependencies.node,
            projectRoot: input.projectRoot,
            runtimeStateDir: runtimeStatePath(input.config.runtimeStateDir)
        },
        execution: input.profile.execution,
        facts: null,
        id: dependencies.createId(),
        identities: [],
        kind: 'single',
        detail: 'detailed',
        loader: input.config.loader,
        placementTrace: null,
        request: { ...input.request, seed: { value: seed } },
        result: null,
        runtime: null,
        seed,
        startedAt: startedAt.toISOString(),
        status: 'started',
        version: dependencies.origin === null ? priorRunRecordVersion : currentRunRecordVersion,
        replayPlan: null,
        replayWitness: currentReplayWitness(),
        replayProfile: recordedReplayProfile(input.profile),
        versions: dependencies.versions
    };
}

export type RunRecordInput = Pick<ResolvedRunInput, 'config' | 'engine' | 'profile' | 'projectRoot' | 'request'>;
