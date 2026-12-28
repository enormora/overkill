import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { currentExecutionOwner, withRunnerInfrastructure, type RunOwner } from './execution-ownership.ts';
import type { ResourceCheckInterval, ResourceCheckOwner, ResourceCheckSnapshot } from './resource-check-protocol.ts';
import type { WorkId } from './test-backbone/identity.ts';
import { ambientValue } from './platform/platform.ts';

export type ResourceCheckDelivery = {
    readonly kind: 'execution' | 'transport';
    readonly run: string;
    readonly flush: () => Promise<void>;
    readonly register: (
        owner: ResourceCheckOwner,
        resource: string,
        consumers: readonly WorkId[],
        finalize: (interval: ResourceCheckInterval) => Promise<void>
    ) => void;
    readonly checkpoint: (snapshot: ResourceCheckSnapshot) => void;
    readonly stop: (owner: ResourceCheckOwner, interval: ResourceCheckInterval, cause: unknown) => void;
    readonly active: (
        interval: Extract<ResourceCheckInterval, { readonly kind: 'attempt'; }>,
        cancel: (cause: unknown) => void
    ) => () => void;
};
const deliveries = ambientValue<ResourceCheckDelivery | null>(
    Symbol.for('@overkill-dev/resource-checks/deliveries/v2'),
    'attempt'
);
const runs = ambientValue<string>(Symbol.for('@overkill-dev/resource-checks/runs/v2'), 'attempt');
const executionRunsKey = Symbol.for('@overkill-dev/resource-checks/execution-runs/v2');

type ExecutionRuns = WeakMap<RunOwner, string>;

function isExecutionRuns(value: unknown): value is ExecutionRuns {
    return value instanceof WeakMap;
}

function sharedExecutionRuns(): ExecutionRuns {
    const existing: unknown = Reflect.get(globalThis, executionRunsKey);
    if (isExecutionRuns(existing)) {
        return existing;
    }
    const created: ExecutionRuns = new WeakMap();
    Object.defineProperty(globalThis, executionRunsKey, { value: created });
    return created;
}

const executionRuns = sharedExecutionRuns();
const checkIdBytes = 16;

function createCheckId(): string {
    return bytesToHex(randomBytes(checkIdBytes));
}

export function currentResourceCheckDelivery(): ResourceCheckDelivery | null {
    return deliveries.read() ?? null;
}
export function withResourceCheckDelivery<Value>(delivery: ResourceCheckDelivery, operation: () => Value): Value {
    return deliveries.runWith(delivery, operation);
}

export function resourceCheckExecutionRunId(): string {
    const run = currentExecutionOwner()?.run;
    if (run === null || run === undefined) {
        return withRunnerInfrastructure(createCheckId);
    }
    const existing = executionRuns.get(run);
    if (existing !== undefined) {
        return existing;
    }
    const id = withRunnerInfrastructure(createCheckId);
    executionRuns.set(run, id);
    return id;
}

function resourceCheckRunId(): string {
    return currentResourceCheckDelivery()?.run ?? runs.read() ?? resourceCheckExecutionRunId();
}

export function createResourceCheckOwner(scope: ResourceCheckOwner['scope']): ResourceCheckOwner {
    return Object.freeze({ run: resourceCheckRunId(), id: withRunnerInfrastructure(createCheckId), scope });
}

export function withStandaloneResourceChecks<Value>(operation: () => Value): Value {
    return runs.runWith(withRunnerInfrastructure(createCheckId), function standaloneRun() {
        return deliveries.runWith(null, operation);
    });
}
