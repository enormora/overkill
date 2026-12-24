import { implementationPlan } from '../engine/body-reference-plan.ts';
import { runtimeStatePath, profileFamilyId, type NormalizedConfig } from '../config/types.ts';
import type { LoadedConfig } from '../config/config-loader.ts';
import type { DefinedReporter, RunResult, TestPlan } from '../packages/engine/engine.entry-point.ts';
import { profileFamilyFacts } from './family-run-facts.ts';

import { runCaseFactsFromTestPlan } from './run-case-facts.ts';
import {
    profilePropertyPolicy,
    resolveDiagnosticLimits,
    resolveProcessUsagePolicy,
    resolveTimingCollection
} from './run-profile-facts.ts';
import { resultWithTimingCollection } from './run-timing-collection.ts';
import type { RunFacts, RunRequest } from './run-types.ts';
import { selectTestProfile } from './test-profile.ts';

type ResolvedRunSeed = {
    readonly value: bigint;
};

type DirectRunFactsInput = {
    readonly config: NormalizedConfig;
    readonly fileSet: string | null;
    readonly profileName: string;
    readonly projectRoot: string;
    readonly seed: ResolvedRunSeed;
    readonly testPlan: TestPlan;
};

function defaultRunRequest(profileName: string, seed: ResolvedRunSeed): RunRequest {
    return {
        baselineUpdateMode: 'none',
        capabilityRestrictions: { mode: 'enabled' },
        capture: 'buffered',
        coverage: false,
        record: false,
        recordForMerge: false,
        lastFailed: false,
        debug: {
            mode: 'off',
            selectors: []
        },
        diagnosticVolume: 'bounded',
        execution: { mode: 'profile-default' },
        measureProcessUsage: null,
        order: 'seeded',
        paths: [],
        profile: profileName,
        processBudgetOverrides: null,
        processUsageSamplingIntervalMilliseconds: null,
        seed,
        selection: { kind: 'all' },
        shard: {
            index: 0,
            total: 1
        },
        timingCollection: 'profile-default',
        verbose: false,
        workers: null
    };
}

export function runConfig(
    loadedConfig: LoadedConfig,
    reporters: readonly DefinedReporter[]
): NormalizedConfig {
    return {
        history: loadedConfig.history,
        loader: loadedConfig.loader,
        outputRenderer: loadedConfig.outputRenderer,
        profiles: loadedConfig.profiles,
        reporters,
        runtimeStateDir: loadedConfig.runtimeStateDir,
        ...loadedConfig.storageProjectRoot === undefined ? {} : { storageProjectRoot: loadedConfig.storageProjectRoot }
    };
}

function directImplementationCatalog(plan: DirectRunFactsInput['testPlan']): RunFacts['implementations'] {
    return implementationPlan(plan)?.catalog ?? null;
}

export function directRunFacts(input: DirectRunFactsInput): RunFacts {
    const request = defaultRunRequest(input.profileName, input.seed);
    if (!Object.hasOwn(input.config.profiles, input.profileName)) {
        throw new Error(`Unknown direct run profile: ${input.profileName}.`);
    }

    const profile = selectTestProfile(input.profileName, input.config);

    return {
        implementations: directImplementationCatalog(input.testPlan),
        family: profileFamilyFacts(profile),
        adapter: null,
        benchmarkHost: null,
        benchmarkCalibration: null,
        benchmarkNormalization: null,
        benchmarkPlacement: null,
        cases: runCaseFactsFromTestPlan(input.testPlan, function directRunFileSet() {
            return input.fileSet;
        }),
        coveragePolicy: null,
        diagnosticVolume: request.diagnosticVolume,
        durationHistory: null,
        environment: {
            node: {
                arch: process.arch,
                platform: process.platform,
                version: process.versions.node
            },
            projectRoot: input.projectRoot,
            runtimeStateDir: runtimeStatePath(input.config.runtimeStateDir)
        },
        execution: {
            benchmarkGarbageCollection: null,
            propertyPolicy: profilePropertyPolicy(profile),
            ...resolveDiagnosticLimits(request.diagnosticVolume, profile),
            baselineUpdateMode: request.baselineUpdateMode,
            capture: request.capture,
            coverage: request.coverage,
            debug: request.debug,
            debuggedCases: [],
            engine: { kind: 'default' },
            maxConcurrency: profile.execution.maxConcurrency,
            order: request.order,
            placementPlan: null,
            processModel: 'in-process',
            profile: input.profileName,
            processUsagePolicy: resolveProcessUsagePolicy(request, profile),
            scheduling: profile.execution.scheduling,
            testFamily: profileFamilyId(profile),
            retries: profile.testFamily === 'integration' ? profile.retries : null,
            runRecords: { persist: false, reasons: [] },
            timingCollection: resolveTimingCollection(request, profile),
            timeoutPolicy: profile.timeouts,
            verbose: request.verbose
        },
        loader: input.config.loader,
        reproducibility: {
            selectedIdentities: input.testPlan.cases.map(function identity(entry) {
                return entry.workId;
            }),
            selection: request.selection,
            seed: String(input.seed.value),
            shard: request.shard,
            shardHashAlgorithm: 'xxh3-64-canonical-json-v1'
        }
    };
}

export function finalizeDirectRunResult(runFacts: RunFacts, result: RunResult): RunResult {
    return resultWithTimingCollection(runFacts.execution.timingCollection, result);
}
