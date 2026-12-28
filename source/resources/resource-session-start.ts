import type { ImplementationInputContext } from '../implementation-reference.ts';
import type { ResourceDependencies } from './resource-definition-shape.ts';
import type { ResourceSessionContract } from './resource-definition-types.ts';
import { resourceImplementationParticipants } from './resource-implementation-participants.ts';

export type ResourceSessionStart<Context extends Readonly<Record<string, unknown>>> = {
    readonly finish: (
        session: Pick<ResourceSessionContract<Context>, 'context' | 'disposeOnce' | 'resourceChecks'>
    ) => ResourceSessionContract<Context>;
    readonly resources: ResourceDependencies;
    readonly context: ImplementationInputContext;
    readonly signal: AbortSignal;
    readonly start: () => Promise<ResourceSessionContract<Context>>;
};

export type StartProjectSession = <Context extends Readonly<Record<string, unknown>>>(
    request: ResourceSessionStart<Context>
) => Promise<ResourceSessionContract<Context>>;

export async function startWithoutImplementations<Context extends Readonly<Record<string, unknown>>>(
    request: ResourceSessionStart<Context>
): Promise<ResourceSessionContract<Context>> {
    const [ participant ] = resourceImplementationParticipants(request.resources);
    if (participant !== undefined) {
        throw new TypeError(`Only the host realm can load the implementation of ${participant.key}.`);
    }
    return await request.start();
}
