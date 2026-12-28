import { createStoredValue } from '../../stored-value.ts';
import { flushNodeCompileCache } from '../node-compile-cache.ts';
import { parseSupervisedParentMessage, supervisedCancellationSchema } from '../supervised-parent-message-schema.ts';
import { createChildProcessOutbox } from '../child-process-outbox.ts';
import {
    encodedAnalysisCollectionFingerprint,
    envelopeMessage,
    readChildProcessEnvelope
} from '../child-process-protocol.ts';
import {
    assignedAnalysisCollection,
    supervisedChildCorrelationId,
    supervisedCancellationCorrelationId,
    type SupervisedAssignmentCommand,
    type SupervisedChildCommand,
    type SupervisedWorkCommand,
    type SupervisedParentMessage,
    type CollectSupervisedAnalysis
} from '../supervised-protocol.ts';
import type { CollectedFamilyMetadata } from '../family-catalog.ts';
import { analysisProcessGroupArgument } from '../supervised-process-group.ts';
import type { SupervisedChildHost } from './supervised-child.ts';

const cancellation = new AbortController();
export const cancellationSignal: AbortSignal = cancellation.signal;
function cancelAnalysis(message: unknown): void {
    if (envelopeMessage(message, supervisedCancellationCorrelationId, supervisedCancellationSchema) !== null) {
        cancellation.abort(new DOMException('Supervised analysis cancelled.', 'AbortError'));
    }
}
export const ownedMessageListeners = new WeakSet<(message: unknown) => void>();

const outbox = createChildProcessOutbox(supervisedChildCorrelationId, {
    disconnect: process.disconnect?.bind(process) ?? null,
    send: process.send?.bind(process) ?? null
});

type ChildMessage = Parameters<SupervisedChildHost['send']>[0];
const ownsAnalysisGroup = process.argv.includes(analysisProcessGroupArgument);
const completesDuringCollection = createStoredValue(false);

function sharesPreparation(
    checkpoint: NonNullable<CollectedFamilyMetadata['definition']['checkpoint']>,
    facts: CollectedFamilyMetadata['facts']
): boolean {
    const { preparation } = checkpoint;
    return preparation.id === facts.id && preparation.version === facts.version &&
        Object.is(preparation.settings, facts.settings) && Object.is(preparation.preparation, facts.preparation);
}

export function encodeCollectedPreparation(message: ChildMessage): unknown {
    if (message.kind !== 'collected') {
        return message;
    }
    const { collectedPlan } = message;
    const { family } = collectedPlan;
    if (family === null) {
        return message;
    }
    const { checkpoint } = family.definition;
    if (checkpoint === null || !sharesPreparation(checkpoint, family.facts)) {
        return message;
    }
    return {
        ...message,
        collectedPlan: {
            ...collectedPlan,
            family: {
                ...family,
                definition: { ...family.definition, checkpoint: { ...checkpoint, preparation: 'family-facts' } }
            }
        }
    };
}

export function send(message: ChildMessage): void {
    if (
        ownsAnalysisGroup &&
        (message.kind === 'result' || message.kind === 'collected' && completesDuringCollection.read())
    ) {
        flushNodeCompileCache();
    }
    outbox.send(encodeCollectedPreparation(message));
}

export async function disconnect(): Promise<void> {
    await outbox.disconnect();
}

async function receiveParentPayload(): Promise<unknown> {
    if (!process.connected) {
        throw new Error('Supervised parent disconnected.');
    }
    return new Promise(function waitForParentMessage(resolve, reject) {
        const listeners = {
            disconnected: function loseParent() {
                process.off('message', listeners.message);
                reject(new Error('Supervised parent disconnected.'));
            },
            message: function receiveMessage(message: unknown) {
                if (
                    envelopeMessage(message, supervisedCancellationCorrelationId, supervisedCancellationSchema) !== null
                ) {
                    return;
                }
                process.off('message', listeners.message);
                process.off('disconnect', listeners.disconnected);
                resolve(message);
            }
        };
        ownedMessageListeners.add(listeners.message);
        process.on('message', listeners.message);
        process.once('disconnect', listeners.disconnected);
    });
}
async function receiveParentMessage(): Promise<SupervisedParentMessage | null> {
    const envelope = readChildProcessEnvelope(await receiveParentPayload(), supervisedChildCorrelationId);
    if (envelope === null) {
        return null;
    }
    try {
        return await parseSupervisedParentMessage(envelope.message);
    } catch (error: unknown) {
        throw error instanceof Error ? error : new Error('Invalid parent IPC payload.');
    }
}

export async function receiveCommand(): Promise<SupervisedChildCommand> {
    const decoded = await receiveParentMessage();
    if (decoded !== null && decoded.kind !== 'assign' && decoded.kind !== 'select-analysis') {
        completesDuringCollection.write(decoded.kind === 'collect' || decoded.kind === 'collect-frozen');
        return decoded;
    }
    throw new Error('Expected a supervised child command.');
}

async function receiveParentAssignment(): Promise<SupervisedWorkCommand> {
    const decoded = await receiveParentMessage();
    if (decoded?.kind === 'assign' || decoded?.kind === 'select-analysis') {
        return decoded;
    }
    throw new Error('Expected a supervised child assignment.');
}
function acknowledgeAnalysisCollection(
    assignment: SupervisedWorkCommand,
    collection: Awaited<ReturnType<CollectSupervisedAnalysis>>,
    encoded: string
): SupervisedAssignmentCommand {
    if (assignment.kind !== 'assign') {
        throw new Error('Expected an assignment after collecting analysis.');
    }
    if (assignedAnalysisCollection(assignment) !== encodedAnalysisCollectionFingerprint(encoded)) {
        throw new TypeError('Frozen analysis assignment changed; collect a new run.');
    }
    return { ...assignment, analysisCollection: collection };
}

export async function receiveAssignment(collect: CollectSupervisedAnalysis): Promise<SupervisedAssignmentCommand> {
    const message = await receiveParentAssignment();
    if (message.kind === 'assign') {
        return message;
    }
    const collection = await collect(message.workIds);
    const encoded = JSON.stringify(collection);
    outbox.send({ kind: 'analysis-collected-json', collection: encoded });
    const assignment = await receiveParentAssignment();
    return acknowledgeAnalysisCollection(assignment, collection, encoded);
}

export const flushSupervisedMessages = outbox.flush;

export function observeAnalysisCancellation(): () => void {
    ownedMessageListeners.add(cancelAnalysis);
    process.on('message', cancelAnalysis);
    return function stopObserving() {
        process.off('message', cancelAnalysis);
    };
}
