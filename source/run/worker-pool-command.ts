import type { WorkId } from '../test-backbone/identity.ts';
import { hasOnlyCaseLocalResources } from '../test-backbone/test-body-resource-attachment.ts';
import { benchmarkProfilePass } from './benchmark-profiling-context.ts';
import { currentSnapshotRun } from './execution-session-context.ts';
import { currentReplayWire } from './replay-wire.ts';
import { runCollectionRootFromResolvedPlan } from './collected-run-plan.ts';
import type {
    PlacementPlan,
    WorkUnit
} from './run-types.ts';
import type { WorkerPoolCommand } from './worker-pool-protocol.ts';
import {
    workerPoolExecutionFacts,
    type WorkerPoolRunRuntime
} from './worker-pool-runtime.ts';
import type { WorkerPoolLeaseMember } from './worker-pool-dispatch-state.ts';

function workerPoolEngine(runtime: WorkerPoolRunRuntime): WorkerPoolCommand['engine'] {
    if (runtime.resolvedRun.engine.kind === 'instance') {
        throw new Error('Instance engines are not supported with worker-pool execution. Use a module engine.');
    }

    return runtime.resolvedRun.engine;
}

function unitPaths(unit: WorkUnit): readonly string[] {
    return Array.from(
        new Set(unit.work.map(function toFile(work) {
            if (work.case.file === null) {
                throw new Error('Worker-pool work units require file-backed cases.');
            }

            return work.case.file;
        }))
    );
}

export function placementRunWork(plan: PlacementPlan): readonly WorkId[] {
    return plan.units.flatMap(function toWork(unit) {
        return unit.work;
    });
}

export function firstPlanUnit(plan: PlacementPlan): WorkUnit {
    const unit = plan.units[0];

    if (unit === undefined) {
        throw new Error('Worker-pool resource acquisition requires a work unit.');
    }

    return unit;
}

function workerFamilyDefinition(runtime: WorkerPoolRunRuntime): WorkerPoolCommand['family'] {
    return runtime.resolvedRun.plan.kind === 'local'
        ? null
        : runtime.resolvedRun.plan.collectedPlan.family?.definition ?? null;
}

function workerSourcePaths(runtime: WorkerPoolRunRuntime, unit: WorkUnit): readonly string[] {
    if (runtime.resolvedRun.plan.kind === 'local' || runtime.resolvedRun.plan.collectedPlan.family === null) {
        return unitPaths(unit);
    }
    return runtime.resolvedRun.plan.collectedPlan.discoveredFiles.map(function file(entry) {
        return entry.file;
    });
}

export function createRunCommand(runtime: WorkerPoolRunRuntime, unit: WorkUnit): WorkerPoolCommand {
    const execution = workerPoolExecutionFacts(runtime.resolvedRun);
    const profiling = benchmarkProfilePass.getStore();

    return {
        implementations: runtime.resolvedRun.facts.implementations,
        implementationContext: { projectRoot: runtime.resolvedRun.facts.environment.projectRoot },
        propertyPolicy: execution.propertyPolicy,
        family: workerFamilyDefinition(runtime),
        debug: execution.debug,
        capture: execution.capture,
        snapshots: currentSnapshotRun(),
        replay: currentReplayWire(),
        ...profiling === undefined ? {} : { benchmarkProfilePass: profiling },
        benchmarkNormalization: runtime.resolvedRun.facts.benchmarkNormalization,
        benchmarkGarbageCollection: execution.benchmarkGarbageCollection,
        attachmentEndpoint: runtime.attachments?.endpoint ?? null,
        collectionTimeoutMilliseconds: runtime.resolvedRun.facts.execution.timeoutPolicy.collectionMilliseconds,
        cwd: runtime.resolvedRun.cwd,
        definitionLocationCapture: 'disabled',
        engine: workerPoolEngine(runtime),
        hardTimeoutMilliseconds: runtime.resolvedRun.facts.execution.timeoutPolicy.hardMilliseconds,
        hostProcess: execution.hostProcess.kind === 'direct'
            ? { kind: 'direct' }
            : {
                kind: 'child',
                nodeArguments: Array.from(execution.hostProcess.nodeArguments)
            },
        maxConcurrency: runtime.resolvedRun.facts.execution.maxConcurrency,
        paths: workerSourcePaths(runtime, unit),
        processBudgets: runtime.resolvedRun.facts.execution.processUsagePolicy.budgets,
        processUsageSamplingIntervalMilliseconds: runtime
            .resolvedRun
            .facts
            .execution
            .processUsagePolicy
            .samplingIntervalMilliseconds,
        root: runCollectionRootFromResolvedPlan(runtime.resolvedRun.plan),
        scheduling: unit.scheduling,
        testFamily: runtime.resolvedRun.facts.execution.testFamily,
        failureArtifacts: runtime.resolvedRun.facts.execution.failureArtifacts,
        retryPolicy: runtime.resolvedRun.facts.execution.retries,
        seed: runtime.resolvedRun.facts.reproducibility.seed,
        timeoutMilliseconds: runtime.resolvedRun.facts.execution.timeoutPolicy.softMilliseconds,
        workerLifecycle: unit.workerLifecycle
    };
}

const caseLocalCatalogs = new WeakMap<WorkerPoolRunRuntime['collectedPlan'], boolean>();

function catalogUsesCaseLocalResources(plan: WorkerPoolRunRuntime['collectedPlan']): boolean {
    const cached = caseLocalCatalogs.get(plan);
    if (cached !== undefined) {
        return cached;
    }

    const caseLocal = plan.files.every(function fileUsesCaseResources(file) {
        return file.cases.every(function caseUsesCaseResources(testCase) {
            return hasOnlyCaseLocalResources(testCase.resourceAttachments);
        });
    });
    caseLocalCatalogs.set(plan, caseLocal);
    return caseLocal;
}

function supportsAssignedFileCollection(command: WorkerPoolCommand): boolean {
    if (command.workerLifecycle === 'fresh-worker-per-unit') {
        return true;
    }

    return command.testFamily === 'integration' && command.benchmarkNormalization === null &&
        command.propertyPolicy === null;
}

function canCollectAssignedFiles(runtime: WorkerPoolRunRuntime, command: WorkerPoolCommand): boolean {
    return supportsAssignedFileCollection(command) && command.family === null && command.replay === null &&
        command.implementations === null && command.engine.kind === 'default' &&
        catalogUsesCaseLocalResources(runtime.collectedPlan);
}

export type WorkerPoolBatchCommand = {
    readonly usesAssignedWork: boolean;
    readonly command: WorkerPoolCommand;
};

export function createBatchRunCommand(
    runtime: WorkerPoolRunRuntime,
    members: readonly [WorkerPoolLeaseMember, ...readonly WorkerPoolLeaseMember[]]
): WorkerPoolBatchCommand {
    const [ first ] = members;
    const command = createRunCommand(runtime, first.unit);
    const usesAssignedWork = canCollectAssignedFiles(runtime, command);
    const paths = usesAssignedWork
        ? Array.from(
            new Set(members.flatMap(function assignedFiles(member) {
                return unitPaths(member.unit);
            }))
        )
        : runtime.collectedPlan.files.map(function collectedFile(file) {
            return file.file;
        });

    return { usesAssignedWork, command: { ...command, paths } };
}
