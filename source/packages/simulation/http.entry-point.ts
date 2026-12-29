import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export {
    assertNoSimulatedHttpHandlerErrors,
    createSimulatedHttpListeningServer,
    startFixedSimulatedHttpServer,
    startSimulatedHttpServer
} from '../../simulation/simulated-http-server.ts';
export type {
    FixedSimulatedHttpServerHandle,
    FixedSimulatedHttpServerOptions,
    SimulatedHttpListeningServer,
    SimulatedHttpServerHandle,
    SimulatedHttpServerOptions
} from '../../simulation/simulated-http-server.ts';
export { simulatedHttpScenarioUrl } from '../../simulation/simulated-http-routing.ts';
export { simulationHtmlResponse, type SimulationHtmlPage } from '../../simulation/simulation-html-response.ts';
