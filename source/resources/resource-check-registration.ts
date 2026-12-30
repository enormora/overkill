import { z } from 'zod/v4';
import { attachImplementationParticipants, readImplementationParticipants } from '../implementation-participant.ts';
import type {
    ResourceCheckCompleteness,
    ResourceCheckIntervalContext,
    ResourceCheckWriter
} from '../resource-check-protocol.ts';
import type { AnyResourceDefinition, Awaitable } from './resource-definition-shape.ts';
import type { ResourceAcquiredHandle } from './resource-definition-types.ts';

export type ResourceCheckObservation = {
    readonly prepare: (context: ResourceCheckIntervalContext) => Awaitable<void>;
    readonly finalize: (context: ResourceCheckIntervalContext) => Awaitable<ResourceCheckCompleteness>;
};

export type ResourceCheckInstallationContext<Resource extends AnyResourceDefinition> = {
    readonly handle: ResourceAcquiredHandle<Resource>;
    readonly resource: string;
    readonly signal: AbortSignal;
    readonly ledger: ResourceCheckWriter;
    readonly cleanup: {
        readonly defer: (cleanup: (signal: AbortSignal) => Awaitable<void>) => void;
    };
};
export type ResourceCheckInstaller<Resource extends AnyResourceDefinition> = (
    context: ResourceCheckInstallationContext<Resource>
) => Awaitable<ResourceCheckObservation>;
export type ResourceCheckObserverReference<Resource extends AnyResourceDefinition> = {
    (context: ResourceCheckInstallationContext<Resource>): Awaitable<ResourceCheckObservation>;
    readonly kind: 'resource-check-observer-reference';
};
export type ResourceCheckObserver<Resource extends AnyResourceDefinition> = ResourceCheckInstaller<Resource>;

const observersKey = Symbol.for('@overkill-dev/resource-checks/v1');
const noInstallers: readonly ResourceCheckInstaller<AnyResourceDefinition>[] = Object.freeze([]);

export function resourceCheckInstallers(
    resource: AnyResourceDefinition
): readonly ResourceCheckInstaller<AnyResourceDefinition>[] {
    const value: unknown = Reflect.get(resource, observersKey);
    if (value === undefined || value === null) {
        return noInstallers;
    }
    return z
        .array(z.custom<ResourceCheckInstaller<AnyResourceDefinition>>(function (entry) {
            return typeof entry === 'function';
        }))
        .parse(value);
}
export function withResourceChecks<Resource extends AnyResourceDefinition>(
    resource: Resource,
    observer: ResourceCheckObserver<Resource>
): Resource {
    const installers = resourceCheckInstallers(resource);
    const decorated = { ...resource, [observersKey]: Object.freeze([ ...installers, observer ]) };
    const participants = readImplementationParticipants(observer).map(function scopedObserver(participant) {
        return {
            ...participant,
            scope: resource.scope,
            key: `resource-observer:${resource.scope}:${resource.name}:${installers.length}:${participant.key}`
        };
    });
    attachImplementationParticipants(decorated, participants);
    Object.freeze(decorated);
    return decorated;
}
