import { ambientValue } from '../platform/platform.ts';
import type {
    AnyResourceDefinition,
    ResourceConsumerBinding,
    ResourceOwnerBinding
} from './resource-definition-shape.ts';
import { withWorkloadCallbacks } from './resource-workload-callbacks.ts';

type OwnerCallbacks = ReturnType<ResourceOwnerBinding['bind']>;
type ConsumerCallbacks = ReturnType<ResourceConsumerBinding['bind']>;
type AdmittedResource = AnyResourceDefinition & { readonly acquire: (context: never) => unknown; };
const owners = ambientValue<ReadonlyMap<ResourceOwnerBinding, OwnerCallbacks>>(
    Symbol('admitted resource owners'),
    'attempt'
);
const consumers = ambientValue<ReadonlyMap<ResourceConsumerBinding, ConsumerCallbacks>>(
    Symbol('admitted resource consumers'),
    'attempt'
);

function admittedOwner(owner: ResourceOwnerBinding, name: string): OwnerCallbacks {
    const callbacks = owners.read()?.get(owner);
    if (callbacks === undefined) {
        throw new TypeError(`Resource "${name}" requires prepared implementation admission.`);
    }
    return callbacks;
}

function admittedConsumer(consumer: ResourceConsumerBinding | null, name: string): ConsumerCallbacks | null {
    if (consumer === null) {
        return null;
    }
    const callbacks = consumers.read()?.get(consumer);
    if (callbacks === undefined) {
        throw new TypeError(`Resource "${name}" requires prepared implementation admission.`);
    }
    return callbacks;
}

export function resourceReferenceCallbacks(resource: AnyResourceDefinition): AdmittedResource {
    if (resource.acquire !== null) {
        return resource;
    }
    const { implementation } = resource;
    const owner = owners.read()?.get(implementation.owner);
    const { serializeHandle, ...callbacks } = owner ??
        {
            serializeHandle: null,
            dispose: null,
            exposeHandle: null,
            acquire(context: Parameters<OwnerCallbacks['acquire']>[0]) {
                return admittedOwner(implementation.owner, resource.name).acquire(context);
            }
        };
    const resolved = {
        ...resource,
        ...callbacks,
        ...serializeHandle === null ? {} : { serializeHandle },
        ...admittedConsumer(implementation.consumer, resource.name)
    };
    return implementation.workload === null ? resolved : withWorkloadCallbacks(resolved, implementation.workload);
}

export async function withResourceOwner<Value>(
    owner: ResourceOwnerBinding,
    callbacks: OwnerCallbacks,
    operation: () => Promise<Value>
): Promise<Value> {
    const bindings = new Map(owners.read());
    bindings.set(owner, callbacks);
    return await owners.runWith(bindings, operation);
}

export async function withResourceConsumer<Value>(
    consumer: ResourceConsumerBinding,
    callbacks: ConsumerCallbacks,
    operation: () => Promise<Value>
): Promise<Value> {
    const bindings = new Map(consumers.read());
    bindings.set(consumer, callbacks);
    return await consumers.runWith(bindings, operation);
}
