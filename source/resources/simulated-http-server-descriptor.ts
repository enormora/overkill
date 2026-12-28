import type { HttpTranscript } from '../packages/simulation/transcript.entry-point.ts';
import type {
    SimulatedHttpServerDefinition,
    SimulationScenarioCatalog
} from '../packages/simulation/simulation.entry-point.ts';
import {
    defineResource,
    type EmptyResourceDependencies,
    type ResourceCreationContext,
    type ResourceDefinition
} from './resources.ts';
import type { ResourceScenarioSlot, ResourceScenarioSlotInput } from './resource-scenario.ts';
import type { LocalHttpServiceHandle } from './local-http-service-descriptor.ts';
import type { LocalServiceAddressRequest } from './local-service-resource.ts';

export type SimulatedHttpServerResourceOptions<
    Name extends string,
    Scenarios extends SimulationScenarioCatalog
> = {
    readonly address: LocalServiceAddressRequest;
    readonly simulation: SimulatedHttpServerDefinition<Name, Scenarios>;
};

export type SimulatedHttpServerResourceHandle<
    Simulation extends {
        readonly scenarios: SimulationScenarioCatalog;
    }
> = {
    readonly baseUrl: string;
    readonly endpoint: LocalHttpServiceHandle['endpoint'];
    readonly scenarioUrl: (scenario: string & keyof Simulation['scenarios'], path: string) => string;
    readonly transcript: HttpTranscript<{ readonly scenario: string | null; }>;
};

export type SimulatedHttpServerResource<
    Simulation extends {
        readonly name: string;
        readonly scenarios: SimulationScenarioCatalog;
    }
> = ResourceDefinition<
    Simulation['name'],
    SimulatedHttpServerResourceHandle<Simulation>,
    EmptyResourceDependencies,
    SimulatedHttpServerResourceHandle<Simulation>,
    Readonly<
        Record<
            Simulation['name'],
            ResourceScenarioSlot<string & keyof Simulation['scenarios'], 'request-routed'>
        >
    >
>;

function simulatedHttpScenarioSlots<
    Name extends string,
    Scenarios extends SimulationScenarioCatalog
>(
    name: Name,
    simulationScenarios: Scenarios
): Readonly<Record<Name, ResourceScenarioSlotInput<string & keyof Scenarios, 'request-routed'>>> {
    const values: [string & keyof Scenarios, ...(string & keyof Scenarios)[]] = [ 'default' ];

    for (const scenarioName in simulationScenarios) {
        if (scenarioName !== 'default') {
            values.push(scenarioName);
        }
    }

    const slots: Record<string, ResourceScenarioSlotInput<string & keyof Scenarios, 'request-routed'>> = {
        [name]: {
            default: 'default',
            timing: 'request-routed',
            values
        }
    };

    return Object.freeze(slots);
}

type SimulatedHttpHandle<
    Name extends string,
    Scenarios extends SimulationScenarioCatalog
> = SimulatedHttpServerResourceHandle<SimulatedHttpServerDefinition<Name, Scenarios>>;

type SimulatedHttpOwnershipContext = Pick<
    ResourceCreationContext,
    'attachments' | 'dependencies' | 'signal'
>;

export type SimulatedHttpBehavior<Name extends string, Scenarios extends SimulationScenarioCatalog> = {
    readonly acquire: (context: SimulatedHttpOwnershipContext) => Promise<SimulatedHttpHandle<Name, Scenarios>>;
    readonly dispose: (
        handle: SimulatedHttpHandle<Name, Scenarios>,
        context: SimulatedHttpOwnershipContext
    ) => Promise<void>;
    readonly exposeHandle: (
        handle: SimulatedHttpHandle<Name, Scenarios>,
        context: Readonly<Record<string, unknown>>
    ) => SimulatedHttpHandle<Name, Scenarios>;
};

export function describeSimulatedHttpServer<
    const Name extends string,
    const Scenarios extends SimulationScenarioCatalog
>(
    simulation: SimulatedHttpServerDefinition<Name, Scenarios>,
    behavior: SimulatedHttpBehavior<Name, Scenarios>
): SimulatedHttpServerResource<SimulatedHttpServerDefinition<Name, Scenarios>> {
    return defineResource({
        name: simulation.name,
        scope: 'per-case',
        requirements: [],
        scenarios: simulatedHttpScenarioSlots(simulation.name, simulation.scenarios),
        acquire: behavior.acquire,
        dispose: behavior.dispose,
        exposeHandle: behavior.exposeHandle
    });
}
