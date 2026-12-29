import { randomUUID } from 'node:crypto';
import type { Clock } from '@enormora/clock';
import { match } from 'ts-pattern';
import { withRunnerInfrastructure } from '../execution-ownership.ts';
import { resourceCheckSnapshotKey } from '../resource-check-snapshot.ts';
import { workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import { createStoredValue, type StoredValue } from '../stored-value.ts';
import type { ResourceCheckInterval, ResourceCheckOwner, ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import type { ResourceCheckFrame } from './resource-check-channel.ts';

export type ResourceCheckConnection = { readonly destroyed: boolean; };
export type ResourceCheckSend = (frame: ResourceCheckFrame) => void;
type RegisteredOwner = {
    readonly owner: ResourceCheckOwner;
    readonly consumers: readonly WorkId[];
    readonly socket: ResourceCheckConnection;
    readonly send: ResourceCheckSend;
};
type PendingFinalization = {
    readonly socket: ResourceCheckConnection;
    readonly finish: (errors: readonly string[]) => void;
};
type Registry = {
    readonly clock: Clock;
    readonly run: string;
    readonly owners: OwnerRegistrations;
    readonly subscribers: OwnerSubscriptions;
    readonly snapshots: Checkpoints;
    readonly stopped: StoppedOwners;
    readonly pending: Finalizations;
    readonly sends: Connections;
    readonly listener: StoredValue<(snapshot: ResourceCheckSnapshot) => void>;
};
const finalizationMilliseconds = 2000;
const lifetime = { kind: 'lifetime' } as const;

function intervalOwners(state: Registry, interval: ResourceCheckInterval): Iterable<RegisteredOwner> {
    if (interval.kind === 'lifetime') {
        return state.owners.values();
    }

    return state.subscribers.get(workIdentityKey(interval.work)) ?? [];
}

function ownsInterval(state: Registry, owner: RegisteredOwner, interval: ResourceCheckInterval): boolean {
    return interval.kind === 'lifetime' || state.subscribers.get(workIdentityKey(interval.work))?.has(owner) === true;
}

function visibleTo(owner: RegisteredOwner, consumer: ResourceCheckConnection): boolean {
    const local = owner.owner.scope === 'per-case' || owner.owner.scope === 'shared-per-worker';
    return !local || owner.socket === consumer;
}
function replySnapshots(
    state: Registry,
    owner: ResourceCheckOwner,
    interval: ResourceCheckInterval
): readonly ResourceCheckSnapshot[] {
    const lifetimeSnapshot = state.snapshots.get(resourceCheckSnapshotKey({ owner, interval: lifetime }));
    const attemptSnapshot = interval.kind === 'attempt'
        ? state.snapshots.get(resourceCheckSnapshotKey({ owner, interval }))
        : undefined;
    return [ lifetimeSnapshot, attemptSnapshot ].flatMap(function retain(snapshot) {
        return snapshot === undefined ? [] : [ snapshot ];
    });
}
function requiresFinalization(state: Registry, owner: RegisteredOwner, interval: ResourceCheckInterval): boolean {
    if (owner.owner.scope !== 'per-case') {
        return true;
    }
    return interval.kind === 'attempt' &&
        state.snapshots.has(resourceCheckSnapshotKey({ owner: owner.owner, interval }));
}

function registerConsumers(state: Registry, owner: RegisteredOwner): void {
    for (const work of owner.consumers) {
        const key = workIdentityKey(work);
        const subscribers = state.subscribers.get(key) ?? new Set<RegisteredOwner>();
        subscribers.add(owner);
        state.subscribers.set(key, subscribers);
    }
}
function register(
    state: Registry,
    socket: ResourceCheckConnection,
    send: ResourceCheckSend,
    frame: Extract<ResourceCheckFrame, { readonly kind: 'register'; }>
): void {
    if (frame.owner.run !== state.run || state.owners.has(frame.owner.id)) {
        throw new Error('Invalid resource owner registration.');
    }
    const registered = { owner: frame.owner, consumers: frame.consumers, socket, send };
    state.owners.set(frame.owner.id, registered);
    registerConsumers(state, registered);
    const snapshot: ResourceCheckSnapshot = {
        owner: frame.owner,
        resource: frame.resource,
        revision: 0,
        interval: lifetime,
        passing: 0,
        failures: [],
        errors: [],
        status: { kind: 'open' }
    };
    state.snapshots.set(resourceCheckSnapshotKey(snapshot), snapshot);
    state.listener.read()(snapshot);
}
function ownerFor(
    state: Registry,
    socket: ResourceCheckConnection,
    id: string,
    interval: ResourceCheckInterval
): RegisteredOwner {
    const owner = state.owners.get(id);
    if (owner?.socket !== socket) {
        throw new Error('Resource owner channel mismatch.');
    }
    if (!ownsInterval(state, owner, interval)) {
        throw new Error('Resource check is outside the owner consumer set.');
    }
    return owner;
}
function checkpoint(state: Registry, socket: ResourceCheckConnection, snapshot: ResourceCheckSnapshot): void {
    const owner = ownerFor(state, socket, snapshot.owner.id, snapshot.interval);
    if (owner.owner.run !== snapshot.owner.run || owner.owner.scope !== snapshot.owner.scope) {
        throw new Error('Resource check execution mismatch.');
    }
    const key = resourceCheckSnapshotKey(snapshot);
    const previous = state.snapshots.get(key);
    if (previous !== undefined && previous.revision >= snapshot.revision) {
        return;
    }
    state.snapshots.set(key, snapshot);
    state.listener.read()(snapshot);
}
function stop(
    state: Registry,
    socket: ResourceCheckConnection,
    frame: Extract<ResourceCheckFrame, { readonly kind: 'stop'; }>
): void {
    const owner = ownerFor(state, socket, frame.owner.id, frame.interval);
    if (frame.interval.kind === 'lifetime' || owner.owner.scope === 'per-case') {
        state.stopped.add(owner.owner.id);
    }
    const consumers = owner.consumers.filter(function affected(work) {
        return frame.interval.kind === 'lifetime' || workIdentityKey(work) === workIdentityKey(frame.interval.work);
    });
    for (const work of consumers) {
        const sends = Array.from(state.sends).filter(function affectedClient([ client ]) {
            return visibleTo(owner, client);
        });
        for (const [ , send ] of sends) {
            send({ kind: 'cancel', work, interval: frame.interval, cause: frame.cause });
        }
    }
}
async function finalizeOwner(
    state: Registry,
    owner: RegisteredOwner,
    interval: ResourceCheckInterval
): Promise<readonly string[]> {
    return new Promise(function awaitOwnerFinalization(resolve) {
        const request = randomUUID();
        const timer = withRunnerInfrastructure(function scheduleFinalization() {
            return state.clock.setTimeout(function finalizationExpired() {
                state.pending.delete(request);
                resolve([ 'Resource owner finalization acknowledgement timed out.' ]);
            }, finalizationMilliseconds);
        });
        state.pending.set(request, {
            socket: owner.socket,
            finish(errors) {
                state.clock.clearTimeout(timer);
                state.pending.delete(request);
                resolve(errors);
            }
        });
        owner.send({ kind: 'finalize-owner', request, owner: owner.owner, interval });
    });
}
async function finalize(
    state: Registry,
    frame: Extract<ResourceCheckFrame, { readonly kind: 'finalize'; }>,
    socket: ResourceCheckConnection,
    send: ResourceCheckSend
): Promise<void> {
    const selected = Array.from(intervalOwners(state, frame.interval)).filter(function owning(owner) {
        return visibleTo(owner, socket) && requiresFinalization(state, owner, frame.interval);
    });
    const results = await Promise.all(selected.map(async function finish(owner) {
        return await finalizeOwner(state, owner, frame.interval);
    }));
    send({
        kind: 'result',
        request: frame.request,
        snapshots: selected.flatMap(function evidence(owner) {
            return replySnapshots(state, owner.owner, frame.interval);
        }),
        errors: results.flat()
    });
}
function admit(
    state: Registry,
    frame: Extract<ResourceCheckFrame, { readonly kind: 'admit'; }>,
    socket: ResourceCheckConnection,
    send: ResourceCheckSend
): void {
    const rejected = Array.from(intervalOwners(state, frame.interval)).some(function unavailable(owner) {
        return visibleTo(owner, socket) &&
            (state.stopped.has(owner.owner.id) || owner.socket.destroyed);
    });
    send({
        kind: 'result',
        request: frame.request,
        snapshots: [],
        errors: rejected ? [ 'Required resource owner is unavailable.' ] : []
    });
}
function finalized(
    state: Registry,
    socket: ResourceCheckConnection,
    frame: Extract<ResourceCheckFrame, { readonly kind: 'finalized'; }>
): void {
    const request = state.pending.get(frame.request);
    if (request?.socket === socket) {
        request.finish(frame.errors);
    }
}
async function receive(
    state: Registry,
    socket: ResourceCheckConnection,
    send: ResourceCheckSend,
    frame: ResourceCheckFrame
): Promise<void> {
    await match(frame)
        .with({ kind: 'register' }, function registerOwner(value) {
            register(state, socket, send, value);
        })
        .with({ kind: 'checkpoint' }, function retain(value) {
            checkpoint(state, socket, value.snapshot);
        })
        .with({ kind: 'stop' }, function stopConsumer(value) {
            stop(state, socket, value);
        })
        .with({ kind: 'finalized' }, function acknowledge(value) {
            finalized(state, socket, value);
        })
        .with({ kind: 'finalize' }, async function finish(value) {
            await finalize(state, value, socket, send);
        })
        .with({ kind: 'admit' }, function admission(value) {
            admit(state, value, socket, send);
        })
        .with({ kind: 'flush' }, function flush(value) {
            send({
                kind: 'result',
                request: value.request,
                snapshots: [],
                errors: []
            });
        })
        .otherwise(function ignoreServerFrames() {
            return undefined;
        });
}
function interruptOwner(state: Registry, socket: ResourceCheckConnection, snapshot: ResourceCheckSnapshot): void {
    if (state.owners.get(snapshot.owner.id)?.socket !== socket || snapshot.status.kind !== 'open') {
        return;
    }
    const interrupted: ResourceCheckSnapshot = {
        ...snapshot,
        revision: snapshot.revision + 1,
        status: { kind: 'incomplete', reasons: [ 'Resource observation channel closed before finalization.' ] }
    };
    state.snapshots.set(resourceCheckSnapshotKey(snapshot), interrupted);
    state.listener.read()(interrupted);
}
function disconnect(state: Registry, socket: ResourceCheckConnection): void {
    state.sends.delete(socket);
    for (const snapshot of state.snapshots.values()) {
        interruptOwner(state, socket, snapshot);
    }
    for (const request of state.pending.values()) {
        if (request.socket === socket) {
            request.finish([ 'Resource observation channel closed.' ]);
        }
    }
}
export type ResourceCheckRegistry = {
    readonly snapshots: () => readonly ResourceCheckSnapshot[];
    readonly observe: (listener: (snapshot: ResourceCheckSnapshot) => void) => void;
    readonly connect: (socket: ResourceCheckConnection, send: ResourceCheckSend) => void;
    readonly disconnect: (socket: ResourceCheckConnection) => void;
    readonly receive: (
        socket: ResourceCheckConnection,
        send: ResourceCheckSend,
        frame: ResourceCheckFrame
    ) => Promise<void>;
};
export function createResourceCheckRegistry(run: string, clock: Clock): ResourceCheckRegistry {
    const state: Registry = {
        clock,
        run,
        owners: new Map(),
        subscribers: new Map(),
        snapshots: new Map(),
        stopped: new Set(),
        pending: new Map(),
        sends: new Map(),
        listener: createStoredValue<(snapshot: ResourceCheckSnapshot) => void>(function ignoreCheckpoint() {
            return undefined;
        })
    };
    return {
        snapshots() {
            return Array.from(state.snapshots.values());
        },
        observe(listener) {
            state.listener.write(listener);
        },
        connect(socket, send) {
            state.sends.set(socket, send);
        },
        disconnect(socket) {
            disconnect(state, socket);
        },
        async receive(socket, send, frame) {
            await receive(state, socket, send, frame);
        }
    };
}

type OwnerRegistrations = Map<string, RegisteredOwner>;

type OwnerSubscriptions = Map<string, Set<RegisteredOwner>>;

type Checkpoints = Map<string, ResourceCheckSnapshot>;

type StoppedOwners = Set<string>;

type Finalizations = Map<string, PendingFinalization>;

type Connections = Map<ResourceCheckConnection, ResourceCheckSend>;
