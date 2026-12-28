import { resolveAssertionLocations } from '../assertion-protocol/assertion-validation.ts';
import type { AssertionNode } from '../assertion-protocol/assertion-node.ts';
import type { SourceLocation } from '../assertion-protocol/assertion-node-shape.ts';
import { serializeValueWithin } from '../compare/serialized-value.ts';
import { createStoredValue } from '../stored-value.ts';
import { workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import type { DebugRecordingProvider, TimelineEntry } from '../test-backbone/test-debug.ts';
import type { DebugAttempt, DebugModuleObservation } from '../test-backbone/debug-attempt.ts';
import { defaultAttachmentLimits } from '../test-backbone/runtime-attachment.ts';

const maximumTerminalReserveBytes = 131_072;
const terminalReserveDivisor = 8;
const checkpointEntryCount = 64;
const providerMetadataBytes = 128;
const measurementCount = 5;
const bodyStartOffset = 0n;
type RecordingBudget = { readonly captureBytes: number; readonly terminalBytes: number; };
function divideRecordingBudget(recordingBytes: number): RecordingBudget {
    const terminalBytes = Math.min(maximumTerminalReserveBytes, Math.floor(recordingBytes / terminalReserveDivisor));
    return { captureBytes: recordingBytes - terminalBytes, terminalBytes };
}
function ignoreCheckpoint(): void {
    return undefined;
}

function entryAt(kind: TimelineEntry['kind'], elapsed: bigint, declared: number | null): TimelineEntry {
    return {
        kind,
        declared,
        reason: null,
        label: null,
        sourceLocations: [],
        atNanoseconds: elapsed.toString()
    };
}
function snapshotLocation(location: SourceLocation): SourceLocation {
    return location.kind === 'unknown' ? { kind: 'unknown' } : {
        kind: 'known',
        file: location.file,
        line: location.line,
        column: location.column
    };
}
function assertionLocations(assertion: AssertionNode): TimelineEntry['sourceLocations'] {
    try {
        return resolveAssertionLocations(assertion.sourceLocations).map(snapshotLocation);
    } catch {
        return [];
    }
}
export function createDebugAttempt(
    work: WorkId,
    recordingBytes: number,
    nowNanoseconds: () => bigint
): DebugAttempt {
    const budget = divideRecordingBudget(recordingBytes);
    const timeline: TimelineEntry[] = [];
    const moduleLoads: DebugModuleObservation[] = [];
    const providers: DebugRecordingProvider[] = [];
    const overlapping = new Map<string, WorkId>();
    const state = {
        origin: nowNanoseconds(),
        bodyStarted: false,
        open: true,
        bytes: 0,
        dropped: 0,
        asserts: 0,
        requires: 0,
        declared: createStoredValue<number | null>(null),
        checkpoint: ignoreCheckpoint
    };
    function reserve(bytes: number): boolean {
        if (state.bytes + bytes > budget.captureBytes) {
            return false;
        }
        state.bytes += bytes;
        return true;
    }
    function count(kind: TimelineEntry['kind'], declared: number | null): void {
        if (kind === 'assert') {
            state.asserts += 1;
        } else if (kind === 'require') {
            state.requires += 1;
        } else if (kind === 'plan') {
            state.declared.write(declared);
        }
    }
    function retainTimeline(entry: TimelineEntry): void {
        if (!reserve(Buffer.byteLength(JSON.stringify(entry)))) {
            state.dropped += 1;
            return;
        }
        timeline.push(entry);
        if (timeline.length === 1 || timeline.length % checkpointEntryCount === 0) {
            state.checkpoint();
        }
    }
    return {
        work,
        isOpen() {
            return state.open;
        },
        bodyOrigin() {
            return state.bodyStarted ? state.origin : null;
        },
        close() {
            state.open = false;
        },
        onCheckpoint(notify) {
            state.checkpoint = notify;
        },
        snapshot() {
            return {
                origin: state.origin,
                timeline: Array.from(timeline),
                moduleLoads: Array.from(moduleLoads),
                overlappingWork: Array.from(overlapping.values()),
                asserts: state.asserts,
                requires: state.requires,
                declared: state.declared.read(),
                dropped: state.dropped
            };
        },
        record(kind, declared) {
            if (!state.open) {
                return;
            }
            if (kind === 'body-start' && timeline.length === 0) {
                state.origin = nowNanoseconds();
                state.bodyStarted = true;
            }
            count(kind, declared);
            retainTimeline(
                entryAt(kind, kind === 'body-start' ? bodyStartOffset : nowNanoseconds() - state.origin, declared)
            );
        },
        assertion(assertion) {
            if (!state.open) {
                return;
            }
            count(assertion.source, null);
            retainTimeline({
                ...entryAt(assertion.source, nowNanoseconds() - state.origin, null),
                label: assertion.message ?? assertion.check,
                sourceLocations: assertionLocations(assertion)
            });
        },
        completeBody(completion) {
            if (!state.open) {
                return;
            }
            const entry: TimelineEntry = completion.kind === 'returned'
                ? entryAt('body-end', nowNanoseconds() - state.origin, null)
                : {
                    ...entryAt('rejection', nowNanoseconds() - state.origin, null),
                    reason: serializeValueWithin(completion.reason, budget.terminalBytes)
                };
            state.bytes += Buffer.byteLength(JSON.stringify(entry));
            timeline.push(entry);
        },
        module(observation) {
            if (!state.open) {
                return;
            }
            if (!reserve(Buffer.byteLength(JSON.stringify(observation)))) {
                state.dropped += 1;
                return;
            }
            moduleLoads.push(observation);
        },
        includeRecording(provider) {
            if (!state.open) {
                return;
            }
            if (providers.length >= defaultAttachmentLimits.maxScopeAttachments) {
                state.dropped += 1;
                return;
            }
            const bytes = Buffer.byteLength(JSON.stringify(provider.name)) + providerMetadataBytes;
            if (!reserve(bytes)) {
                state.dropped += 1;
                return;
            }
            providers.push({ name: provider.name, recorded: provider.recorded });
        },
        recordingProviders() {
            return Array.from(providers);
        },
        overlap(other) {
            const key = workIdentityKey(other);
            if (!state.open || key === workIdentityKey(work) || overlapping.has(key)) {
                return;
            }
            if (!reserve(Buffer.byteLength(JSON.stringify(other)) * measurementCount)) {
                state.dropped += 1;
                return;
            }
            overlapping.set(key, other);
        },
        retainValue(value) {
            const encoded = serializeValueWithin(value, budget.captureBytes - state.bytes);
            return reserve(Buffer.byteLength(JSON.stringify(encoded))) ? encoded : null;
        },
        drop(dropped) {
            state.dropped += dropped;
        }
    };
}
