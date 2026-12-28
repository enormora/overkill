import {
    localHttpServiceFactory,
    type CreateLocalHttpServiceResource
} from '../resources/local-http-service-descriptor.ts';
import {
    localProcessServiceFactory,
    type CreateLocalProcessServiceResource
} from '../resources/local-process-service-descriptor.ts';
import {
    describeSimulatedHttpServer,
    type SimulatedHttpServerResource,
    type SimulatedHttpServerResourceOptions
} from '../resources/simulated-http-server-descriptor.ts';
import type {
    SimulatedHttpServerDefinition,
    SimulationScenarioCatalog
} from '../packages/simulation/simulation.entry-point.ts';

type HostService<Input> = Input & {
    readonly dispose: () => Promise<never>;
    readonly ready: () => Promise<never>;
    readonly start: () => Promise<never>;
};

export async function rejectOutsideHostRealm(resource: string): Promise<never> {
    throw new Error(`The resource "${resource}" runs in the host realm. A browser page cannot start it.`);
}

function hostService<Input extends { readonly name: string; }>(input: Input): HostService<Input> {
    async function reject(): Promise<never> {
        return await rejectOutsideHostRealm(input.name);
    }
    return { ...input, dispose: reject, ready: reject, start: reject };
}

export const createLocalHttpServiceResource: CreateLocalHttpServiceResource = localHttpServiceFactory(
    function defineHostHttpService({ address, dependencies, name, requirements, scope }) {
        return hostService({ address, dependencies, name, requirements, scope });
    }
);

export const createLocalProcessServiceResource: CreateLocalProcessServiceResource = localProcessServiceFactory(
    function defineHostProcessService({ address, dependencies, name, requirements, scope }) {
        return hostService({ address, dependencies, name, requirements, scope });
    }
);

export function createSimulatedHttpServerResource<
    const Name extends string,
    const Scenarios extends SimulationScenarioCatalog
>(
    options: SimulatedHttpServerResourceOptions<Name, Scenarios>
): SimulatedHttpServerResource<SimulatedHttpServerDefinition<Name, Scenarios>> {
    async function reject(): Promise<never> {
        return await rejectOutsideHostRealm(options.simulation.name);
    }
    return describeSimulatedHttpServer(options.simulation, {
        acquire: reject,
        dispose: reject,
        exposeHandle(handle) {
            return handle;
        }
    });
}
