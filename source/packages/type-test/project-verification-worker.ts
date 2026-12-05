import { availableParallelism } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parentPort, Worker, type MessagePort as WorkerMessagePort } from 'node:worker_threads';
import type { FrozenInputs } from './frozen-inputs.ts';
import { createProjectInputVerifier } from './project-input-verifier.ts';

type Fingerprints = ReadonlyMap<string, string>;
type VerifyInputs = (signal: AbortSignal) => Fingerprints;
export type ProjectWorker = {
    readonly on: (event: 'message', receive: (reply: WorkerReply) => void) => void;
    readonly once: (event: 'error' | 'exit', disconnect: () => void) => void;
    readonly postMessage: (message: Readonly<FrozenInputs> | null, transfer: readonly []) => void;
    readonly ref: () => void;
    readonly unref: () => void;
    readonly terminate: () => Promise<number>;
};
type CreateProjectWorker = () => ProjectWorker;
export type ProjectVerificationRuntime = {
    readonly createWorker: CreateProjectWorker;
    readonly createVerifier: (inputs: FrozenInputs) => VerifyInputs;
    readonly availableParallelism: () => number;
};
type WorkerReply = { readonly kind: 'invalid'; readonly error: unknown; } | { readonly kind: 'verified'; };
type ShardReply = WorkerReply | { readonly kind: 'unavailable'; };
export type ProjectVerification = {
    readonly verify: (signal: AbortSignal) => Promise<Fingerprints>;
    readonly close: () => Promise<void> | void;
};
type Shard = {
    readonly verify: (signal: AbortSignal) => Promise<ShardReply>;
    readonly close: () => Promise<void>;
};
type ObservedPath = { readonly path: string; };
type ShardRequest = PromiseWithResolvers<ShardReply>;

const minimumFilesForParallelVerification = 512;
const projectShardCount = 2;
const observationWeights: Readonly<Record<keyof FrozenInputs, number>> = {
    files: 8,
    directories: 2,
    directoryEntries: 8,
    probes: 2,
    realPaths: 1,
    stats: 2
};
const observationKinds = [ 'files', 'directories', 'directoryEntries', 'probes', 'realPaths', 'stats' ] as const;
const verified: WorkerReply = { kind: 'verified' };
const unavailable: ShardReply = { kind: 'unavailable' };

function serveProjectVerification(port: WorkerMessagePort): void {
    port.once('message', function receiveProjectInputs(inputs: FrozenInputs) {
        const verifyInputs = createProjectInputVerifier(inputs);
        port.on('message', function verifyProject() {
            try {
                const controller = new AbortController();
                verifyInputs(controller.signal);
                port.postMessage(verified, []);
            } catch (error: unknown) {
                const reply: WorkerReply = { kind: 'invalid', error };
                port.postMessage(reply, []);
            }
        });
    });
}

if (parentPort !== null && process.argv[1] === fileURLToPath(import.meta.url)) {
    serveProjectVerification(parentPort);
}

function projectWorkByDirectory(
    inputs: FrozenInputs,
    resolveDirectory: (path: string) => string
): ReadonlyMap<string, number> {
    const weights = new Map<string, number>();
    const verifiedFiles = new Set(
        inputs
            .files
            .filter(function readsFile(entry) {
                return entry.value !== null;
            })
            .map(function filePath(entry) {
                return entry.path;
            })
    );
    for (const kind of observationKinds) {
        const observations = inputs[kind];
        for (const { path } of observations) {
            const directory = resolveDirectory(path);
            const weight = kind === 'probes' && verifiedFiles.has(path) ? 0 : observationWeights[kind];
            weights.set(directory, (weights.get(directory) ?? 0) + weight);
        }
    }
    return weights;
}

function assignVerificationDirectories(weightsByDirectory: ReadonlyMap<string, number>): ReadonlyMap<string, number> {
    const weights = Array.from(weightsByDirectory).toSorted(function heavierDirectory(left, right) {
        return right[1] - left[1];
    });
    const partitions = new Map<string, number>();
    const shardWeights: [number, number] = [ 0, 0 ];
    for (const [ directory, weight ] of weights) {
        const shard = shardWeights[0] <= shardWeights[1] ? 0 : 1;
        shardWeights[shard] += weight;
        partitions.set(directory, shard);
    }
    return partitions;
}

function partitionInputs(inputs: FrozenInputs): readonly FrozenInputs[] {
    const directories = new Map<string, string>();
    function resolveDirectory(path: string): string {
        const known = directories.get(path);
        if (known !== undefined) {
            return known;
        }
        const directory = dirname(path);
        directories.set(path, directory);
        return directory;
    }
    const partitions = assignVerificationDirectories(projectWorkByDirectory(inputs, resolveDirectory));
    return [ 0, 1 ].map(function projectShard(shard) {
        function isAssigned(observation: ObservedPath): boolean {
            return partitions.get(resolveDirectory(observation.path)) === shard;
        }

        return {
            files: inputs.files.filter(isAssigned),
            directories: inputs.directories.filter(isAssigned),
            probes: inputs.probes.filter(isAssigned),
            directoryEntries: inputs.directoryEntries.filter(isAssigned),
            stats: inputs.stats.filter(isAssigned),
            realPaths: inputs.realPaths.filter(isAssigned)
        };
    });
}

function sendShardMessage(worker: ProjectWorker, message: Readonly<FrozenInputs> | null): boolean {
    try {
        worker.postMessage(message, []);
        return true;
    } catch {
        return false;
    }
}

type WorkerRequest = { readonly result: Promise<ShardReply>; readonly release: () => void; };

function initializeShard(
    worker: ProjectWorker,
    inputs: FrozenInputs,
    receive: (reply: WorkerReply) => void,
    disconnect: () => void
): void {
    worker.on('message', receive);
    worker.once('error', disconnect);
    worker.once('exit', disconnect);
    worker.unref();
    if (!sendShardMessage(worker, inputs)) {
        disconnect();
    }
}

function startShard(inputs: FrozenInputs, createWorker: CreateProjectWorker): Shard {
    const worker = createWorker();
    let available = true;
    let pending: ShardRequest | null = null;
    function disconnect(): void {
        available = false;
        pending?.resolve(unavailable);
    }

    initializeShard(worker, inputs, function receive(reply) {
        pending?.resolve(reply);
    }, disconnect);

    function startRequest(signal: AbortSignal): WorkerRequest {
        const request = Promise.withResolvers<ShardReply>();
        function cancel(): void {
            available = false;
            request.reject(signal.reason);
        }

        pending = request;
        signal.addEventListener('abort', cancel, { once: true });
        worker.ref();
        if (!sendShardMessage(worker, null)) {
            disconnect();
        }
        return {
            result: request.promise,
            release() {
                worker.unref();
                signal.removeEventListener('abort', cancel);
                pending = null;
            }
        };
    }

    return {
        async verify(signal) {
            signal.throwIfAborted();
            if (!available) {
                return unavailable;
            }
            if (pending !== null) {
                throw new Error('Project input verification is already in progress.');
            }
            const request = startRequest(signal);
            try {
                return await request.result;
            } finally {
                request.release();
            }
        },
        async close() {
            await worker.terminate();
        }
    };
}

function createInlineVerification(inputs: FrozenInputs, runtime: ProjectVerificationRuntime): ProjectVerification {
    let verifyInputs: VerifyInputs | null = null;
    return {
        async verify(signal) {
            signal.throwIfAborted();
            verifyInputs = verifyInputs ?? runtime.createVerifier(inputs);
            return verifyInputs(signal);
        },
        close() {
            return undefined;
        }
    };
}

function verifiedFingerprints(inputs: FrozenInputs): Fingerprints {
    const fingerprints = new Map<string, string>();
    for (const { path, value } of inputs.files) {
        if (value !== null) {
            fingerprints.set(path, value);
        }
    }
    return fingerprints;
}

function tryStartShard(inputs: FrozenInputs, createWorker: CreateProjectWorker): Shard | null {
    try {
        return startShard(inputs, createWorker);
    } catch {
        return null;
    }
}

async function startProjectShards(
    inputs: FrozenInputs,
    createWorker: CreateProjectWorker
): Promise<readonly Shard[] | null> {
    const starters = partitionInputs(inputs).map(function start(inputsForShard) {
        return tryStartShard(inputsForShard, createWorker);
    });
    const shards = starters.filter(function started(shard) {
        return shard !== null;
    });
    if (shards.length === projectShardCount) {
        return shards;
    }
    await Promise.allSettled(shards.map(async function closeStartedShard(shard) {
        await shard.close();
    }));
    return null;
}

export async function openProjectVerificationWith(
    inputs: FrozenInputs,
    runtime: ProjectVerificationRuntime
): Promise<ProjectVerification> {
    const inline = createInlineVerification(inputs, runtime);
    if (
        inputs.files.length < minimumFilesForParallelVerification ||
        runtime.availableParallelism() < projectShardCount
    ) {
        return inline;
    }
    const shards = await startProjectShards(inputs, runtime.createWorker);
    if (shards === null) {
        return inline;
    }
    const fingerprints = verifiedFingerprints(inputs);
    return {
        async verify(signal) {
            const replies = await Promise.all(shards.map(async function verifyShard(shard) {
                return await shard.verify(signal);
            }));
            signal.throwIfAborted();
            for (const reply of replies) {
                if (reply.kind === 'invalid') {
                    throw reply.error;
                }
            }
            const useInline = replies.some(function isUnavailable(reply) {
                return reply.kind === 'unavailable';
            });
            return useInline ? await inline.verify(signal) : fingerprints;
        },
        async close() {
            await Promise.allSettled(shards.map(async function closeShard(shard) {
                await shard.close();
            }));
        }
    };
}

const nodeVerification: ProjectVerificationRuntime = {
    availableParallelism,
    createVerifier: createProjectInputVerifier,
    createWorker() {
        return new Worker(new URL(import.meta.url));
    }
};

export async function openProjectVerification(inputs: FrozenInputs): Promise<ProjectVerification> {
    return await openProjectVerificationWith(inputs, nodeVerification);
}
