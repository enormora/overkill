import type { HttpTranscript } from '../packages/simulation/transcript.entry-point.ts';
import {
    assertNoSimulatedHttpHandlerErrors,
    createSimulatedHttpListeningServer,
    simulatedHttpScenarioUrl
} from '../packages/simulation/http.entry-point.ts';
import type {
    SimulatedHttpServerDefinition,
    SimulationScenarioCatalog
} from '../packages/simulation/simulation.entry-point.ts';
import { withHttpSimulationWitness } from './simulated-http-witness.ts';
import { createLocalHttpServiceResource } from './local-http-service-resource.ts';
import type { LocalHttpServer, LocalHttpServiceHandle } from './local-http-service-descriptor.ts';
import {
    describeSimulatedHttpServer,
    type SimulatedHttpServerResource,
    type SimulatedHttpServerResourceHandle,
    type SimulatedHttpServerResourceOptions
} from './simulated-http-server-descriptor.ts';

type SimulatedHttpLocalService = LocalHttpServiceHandle & {
    readonly transcript: HttpTranscript<{ readonly scenario: string | null; }>;
};

function simulatedHttpServerResourceHandle<
    Simulation extends {
        readonly scenarios: SimulationScenarioCatalog;
    }
>(
    service: SimulatedHttpLocalService,
    scenario: string & keyof Simulation['scenarios']
): SimulatedHttpServerResourceHandle<Simulation> {
    return Object.freeze({
        baseUrl: simulatedHttpScenarioUrl(service.baseUrl, scenario, '/'),
        endpoint: service.endpoint,
        transcript: service.transcript,
        scenarioUrl(requestedScenario: string & keyof Simulation['scenarios'], path: string) {
            return simulatedHttpScenarioUrl(service.baseUrl, requestedScenario, path);
        }
    });
}

function selectedScenario(context: Readonly<Record<string, unknown>>, name: string): string {
    const scenarios: unknown = Reflect.get(context, 'scenarios');

    if (typeof scenarios !== 'object' || scenarios === null) {
        return 'default';
    }

    const selected: unknown = Reflect.get(scenarios, name);

    return typeof selected === 'string' ? selected : 'default';
}

export function defineSimulatedHttpService<
    const Name extends string,
    const Scenarios extends SimulationScenarioCatalog
>(
    options: SimulatedHttpServerResourceOptions<Name, Scenarios>,
    createListeningServer: typeof createSimulatedHttpListeningServer
): SimulatedHttpServerResource<SimulatedHttpServerDefinition<Name, Scenarios>> {
    const handlerErrors = new WeakMap<LocalHttpServer, readonly unknown[]>();
    const transcripts = new WeakMap<LocalHttpServer, SimulatedHttpLocalService['transcript']>();
    const acquiredServices = new WeakMap<
        SimulatedHttpServerResourceHandle<SimulatedHttpServerDefinition<Name, Scenarios>>,
        SimulatedHttpLocalService
    >();
    const service = createLocalHttpServiceResource({
        name: options.simulation.name,
        scope: 'per-case',
        requirements: [],
        dependencies: {},
        address: options.address,
        createServer(context) {
            context.signal.throwIfAborted();
            const listeningServer = createListeningServer(
                options.simulation,
                context.address.host
            );

            handlerErrors.set(listeningServer.server, listeningServer.errors);
            transcripts.set(listeningServer.server, listeningServer.transcript);

            return listeningServer.server;
        },
        handle(localService, server): SimulatedHttpLocalService {
            const transcript = transcripts.get(server);

            if (transcript === undefined) {
                throw new TypeError('Simulated HTTP server transcript is unavailable.');
            }

            return Object.freeze({ ...localService, transcript });
        },
        dispose(server) {
            assertNoSimulatedHttpHandlerErrors(handlerErrors.get(server) ?? []);
        }
    }, {
        kind: 'custom',
        transcript(server) {
            const transcript = transcripts.get(server);

            if (transcript === undefined) {
                throw new TypeError('Simulated HTTP server transcript is unavailable.');
            }

            return transcript;
        }
    });

    return withHttpSimulationWitness(
        describeSimulatedHttpServer(options.simulation, {
            async acquire(context) {
                const localService = await service.acquire({
                    attachments: context.attachments,
                    dependencies: context.dependencies,
                    signal: context.signal,
                    scenarios: {},
                    workload: null
                });
                const handle = simulatedHttpServerResourceHandle<SimulatedHttpServerDefinition<Name, Scenarios>>(
                    localService,
                    'default'
                );

                acquiredServices.set(handle, localService);

                return handle;
            },
            async dispose(handle, context) {
                const localService = acquiredServices.get(handle);

                if (localService === undefined) {
                    return undefined;
                }

                acquiredServices.delete(handle);

                return service.dispose?.(localService, {
                    attachments: context.attachments,
                    dependencies: context.dependencies,
                    signal: context.signal,
                    scenarios: {},
                    workload: null
                });
            },
            exposeHandle(handle, context) {
                return simulatedHttpServerResourceHandle<SimulatedHttpServerDefinition<Name, Scenarios>>(
                    handle,
                    selectedScenario(context, options.simulation.name)
                );
            }
        }),
        options.simulation.name
    );
}

export function createSimulatedHttpServerResource<
    const Name extends string,
    const Scenarios extends SimulationScenarioCatalog
>(
    options: SimulatedHttpServerResourceOptions<Name, Scenarios>
): SimulatedHttpServerResource<SimulatedHttpServerDefinition<Name, Scenarios>> {
    return defineSimulatedHttpService(options, createSimulatedHttpListeningServer);
}
