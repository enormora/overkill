import { maximumSerializationBudget } from '../compare/diagnostic-projection.ts';
import type { DiagnosticVolume } from '../engine/diagnostic-volume.ts';
import type { FailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';
import type { PropertyPolicy } from '../test-backbone/property-node.ts';
import type { AttachmentLimits } from '../test-backbone/runtime-attachment.ts';
import { copyProcessBudgets } from '../config/snapshot.ts';
import type {
    ProcessBudgets,
    ProcessUsagePolicy,
    ProfileConfig,
    RunRecordPersistenceFacts,
    RunRecordPersistenceReason,
    Scheduling,
    TimingCollectionMode
} from '../config/types.ts';
import type { RunRequest } from './run-types.ts';
import { invalidRequest } from './run-errors.ts';
import { currentExecutionSession } from './execution-session-context.ts';

export function profilePropertyPolicy(profile: ProfileConfig): PropertyPolicy | null {
    return profile.testFamily === 'property' || profile.testFamily === 'integration' ? profile.property : null;
}

export function resolveRunScheduling(request: RunRequest, profile: ProfileConfig): Scheduling {
    return request.execution.mode === 'serial' ? 'serial' : profile.execution.scheduling;
}

function disabledProcessBudgets(): ProcessBudgets {
    return {
        activeResourceCount: null,
        javaScriptEngineHeapBytes: null,
        residentSetBytes: null,
        residentSetGrowthBytesPerSecond: null
    };
}

function resolveProcessBudgets(
    configBudgets: ProcessBudgets,
    requestOverrides: ProcessBudgets | null
): ProcessBudgets {
    if (requestOverrides === null) {
        return copyProcessBudgets(configBudgets);
    }

    return {
        activeResourceCount: requestOverrides.activeResourceCount ?? configBudgets.activeResourceCount,
        javaScriptEngineHeapBytes: requestOverrides.javaScriptEngineHeapBytes ??
            configBudgets.javaScriptEngineHeapBytes,
        residentSetBytes: requestOverrides.residentSetBytes ?? configBudgets.residentSetBytes,
        residentSetGrowthBytesPerSecond: requestOverrides.residentSetGrowthBytesPerSecond ??
            configBudgets.residentSetGrowthBytesPerSecond
    };
}

function hasProcessBudgets(processBudgets: ProcessBudgets): boolean {
    return processBudgets.activeResourceCount !== null ||
        processBudgets.javaScriptEngineHeapBytes !== null ||
        processBudgets.residentSetBytes !== null ||
        processBudgets.residentSetGrowthBytesPerSecond !== null;
}

function assertProcessBudgetOverridesAllowed(
    measureProcessUsage: boolean,
    requestOverrides: ProcessBudgets | null
): void {
    if (!measureProcessUsage && requestOverrides !== null && hasProcessBudgets(requestOverrides)) {
        invalidRequest('Process budget overrides require process usage measurement.');
    }
}

export function resolveProcessUsagePolicy(
    request: RunRequest,
    profile: ProfileConfig
): ProcessUsagePolicy {
    const configuredPolicy = profile.processUsage;
    const measureProcessUsage = request.measureProcessUsage ?? configuredPolicy.measure;
    const processUsageSamplingIntervalMilliseconds = request.processUsageSamplingIntervalMilliseconds ??
        configuredPolicy.samplingIntervalMilliseconds;
    const processBudgets = measureProcessUsage
        ? resolveProcessBudgets(configuredPolicy.budgets, request.processBudgetOverrides)
        : disabledProcessBudgets();

    assertProcessBudgetOverridesAllowed(measureProcessUsage, request.processBudgetOverrides);

    return {
        budgets: processBudgets,
        measure: measureProcessUsage,
        samplingIntervalMilliseconds: processUsageSamplingIntervalMilliseconds
    };
}

function strategyRequiresPreciseTiming(profile: ProfileConfig): boolean {
    return profile.execution.processModel === 'worker-pool' &&
        (
            profile.execution.assignmentPolicy === 'duration-history-balanced' ||
            profile.execution.hedging.mode === 'on'
        );
}

export function resolveTimingCollection(
    request: RunRequest,
    profile: ProfileConfig
): TimingCollectionMode {
    if (request.timingCollection === 'precise' || strategyRequiresPreciseTiming(profile)) {
        return 'precise';
    }

    return profile.timings.collection;
}

export function resolveRunRecordPersistence(request: RunRequest, profile: ProfileConfig): RunRecordPersistenceFacts {
    if (currentExecutionSession() !== null) {
        if (request.recordForMerge) {
            invalidRequest('--record-for-merge is only supported by ordinary runs outside execution sessions.');
        }
        return { persist: false, reasons: [] };
    }
    const candidates: readonly (readonly [boolean, RunRecordPersistenceReason])[] = [
        [ profile.runRecords.persist === 'always', 'profile' ],
        [ request.record, 'request' ],
        [ request.lastFailed, 'last-failed' ],
        [ request.recordForMerge, 'merge' ],
        [ request.coverage, 'coverage' ],
        [ request.debug.mode !== 'off', 'debug' ]
    ];
    const reasons = candidates.flatMap(function requestedReason([ enabled, reason ]) {
        return enabled ? reason : [];
    });
    return { persist: true, reasons: reasons.length === 0 ? [ 'history' ] : reasons };
}

const inMemoryItemBytes = 67_108_864;
const storeBoundBytes = Number.MAX_SAFE_INTEGER;

export type DiagnosticLimits = {
    readonly attachments: AttachmentLimits | null;
    readonly failureArtifacts: FailureArtifactPolicy;
};

function profileAttachmentLimits(profile: ProfileConfig): AttachmentLimits | null {
    return profile.testFamily === 'benchmark' || profile.testFamily === 'integration' ? profile.attachments : null;
}

function expandAttachmentLimits(limits: AttachmentLimits): AttachmentLimits {
    return {
        maxArtifactBytes: storeBoundBytes,
        maxInlineBytes: Math.max(limits.maxInlineBytes, inMemoryItemBytes),
        maxScopeAttachments: limits.maxScopeAttachments,
        maxScopeBytes: storeBoundBytes,
        maxTranscriptBodyBytes: Math.max(limits.maxTranscriptBodyBytes, inMemoryItemBytes)
    };
}

function expandSerialization(budget: FailureArtifactPolicy['serialization']): FailureArtifactPolicy['serialization'] {
    return {
        arrayEntries: Math.max(budget.arrayEntries, maximumSerializationBudget.arrayEntries),
        depth: Math.max(budget.depth, maximumSerializationBudget.depth),
        objectEntries: Math.max(budget.objectEntries, maximumSerializationBudget.objectEntries),
        operandBytes: Math.max(budget.operandBytes, maximumSerializationBudget.operandBytes),
        stringBytes: Math.max(budget.stringBytes, maximumSerializationBudget.stringBytes),
        visitedNodes: Math.max(budget.visitedNodes, maximumSerializationBudget.visitedNodes)
    };
}

export function resolveDiagnosticLimits(volume: DiagnosticVolume, profile: ProfileConfig): DiagnosticLimits {
    const attachments = profileAttachmentLimits(profile);
    const { failureArtifacts } = profile;
    if (volume === 'bounded') {
        return { attachments, failureArtifacts };
    }

    return {
        attachments: attachments === null ? null : expandAttachmentLimits(attachments),
        failureArtifacts: {
            capturedOutputBytes: Math.max(failureArtifacts.capturedOutputBytes, inMemoryItemBytes),
            debugRecordingBytes: Math.max(failureArtifacts.debugRecordingBytes, inMemoryItemBytes),
            rendering: failureArtifacts.rendering,
            serialization: expandSerialization(failureArtifacts.serialization)
        }
    };
}
