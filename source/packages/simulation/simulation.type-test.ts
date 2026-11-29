import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import {
    defineSimulatedHttpServer,
    defineSimulation,
    type ScenarioKeyOf,
    type SimulatedHttpHandler,
    type SimulationScenarioFor
} from './simulation.entry-point.ts';
import {
    startFixedSimulatedHttpServer,
    startSimulatedHttpServer,
    type FixedSimulatedHttpServerHandle,
    type SimulatedHttpServerHandle
} from './http.entry-point.ts';

const successStatus = 200;
const outageStatus = 503;
type SuccessStatus = typeof successStatus;
type OutageStatus = typeof outageStatus;
const simulation = defineSimulation({
    name: 'api',
    scenarios: {
        default: { status: successStatus, title: 'standard responses' },
        outage: { status: outageStatus, title: 'upstream outage' }
    }
});
const httpSimulation = defineSimulatedHttpServer({
    name: 'http-api',
    scenarios: {
        default: { status: successStatus, title: 'standard responses' },
        outage: { status: outageStatus, title: 'upstream outage' }
    },
    handle(_request, scenario) {
        return Response.json({ status: scenario.descriptor.status });
    }
});

export const testNode = suite('Simulation scenarios and planning', [
    suite('Simulation scenarios and observations', [
        test('preserves finite scenario keys and descriptors', function (scope) {
            scope.assert(types.equal<ScenarioKeyOf<typeof simulation>, 'default' | 'outage'>());
            scope.assert(types.equal<
                IsEqual<SimulationScenarioFor<typeof simulation, 'outage'>, {
                    readonly status: OutageStatus;
                    readonly title: 'upstream outage';
                }>,
                true
            >());
            scope.assert(types.equal<IsEqual<typeof simulation.scenarios.outage.status, OutageStatus>, true>());
            return scope.assert.collect();
        }),
        test('types simulated HTTP handlers from scenario catalogs', function (scope) {
            scope.assert(
                types.equal<
                    IsEqual<typeof httpSimulation.handle, SimulatedHttpHandler<typeof httpSimulation.scenarios>>,
                    true
                >()
            );
            scope.assert(types.acceptsCall, async function () {
                return httpSimulation.handle(new Request('https://example.test'), {
                    descriptor: httpSimulation.scenarios.default,
                    key: 'default'
                });
            });
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return httpSimulation.handle(new Request('https://example.test'), {
                        descriptor: httpSimulation.scenarios.default,
                        key: 'missing'
                    });
                }
            );
            return scope.assert.collect();
        }),
        test('requires a catalog key to launch a fixed server', function (scope) {
            const inferredResult2 = isEqualTo<Promise<FixedSimulatedHttpServerHandle>>()(
                startFixedSimulatedHttpServer({ simulation: httpSimulation, scenario: 'outage' })
            );
            scope.assert(types.equal<typeof inferredResult2, true>());
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return startFixedSimulatedHttpServer<typeof httpSimulation.name, typeof httpSimulation.scenarios>({
                        simulation: httpSimulation
                    });
                }
            );
            scope.assert(
                types.rejectsCall('argument-type'),
                async function () {
                    return startFixedSimulatedHttpServer<typeof httpSimulation.name, typeof httpSimulation.scenarios>({
                        simulation: httpSimulation,
                        scenario: 'missing'
                    });
                }
            );
            scope.assert(types.lacksKey<FixedSimulatedHttpServerHandle, 'scenarioUrl'>());
            return scope.assert.collect();
        }),
        test('types launched simulated HTTP server handles from scenario catalogs', function (scope) {
            const inferredResult3 = isEqualTo<Promise<SimulatedHttpServerHandle<typeof httpSimulation>>>()(
                startSimulatedHttpServer({ simulation: httpSimulation })
            );
            scope.assert(types.equal<typeof inferredResult3, true>());
            scope.assert(types.equal<
                IsEqual<
                    SimulatedHttpServerHandle<typeof httpSimulation>['scenarioUrl'],
                    (scenario: 'default' | 'outage', path: string) => string
                >,
                true
            >());
            return scope.assert.collect();
        })
    ]),
    test('infers scenario keys and status in HTTP handlers', function (scope) {
        const simulationWithHandler = defineSimulatedHttpServer({
            name: 'http-api',
            scenarios: {
                default: { status: successStatus, title: 'standard responses' },
                outage: { status: outageStatus, title: 'upstream outage' }
            },
            handle(_request, scenario) {
                scope.assert(types.assignableTo<typeof scenario.key, 'default' | 'outage'>());
                scope.assert(
                    types.equal<IsEqual<typeof scenario.descriptor.status, OutageStatus | SuccessStatus>, true>()
                );

                return Response.json({ status: scenario.descriptor.status });
            }
        });
        scope.assert(types.equal<ScenarioKeyOf<typeof simulationWithHandler>, 'default' | 'outage'>());
        scope.assert(
            types.equal<
                IsEqual<
                    typeof simulationWithHandler.handle,
                    SimulatedHttpHandler<typeof simulationWithHandler.scenarios>
                >,
                true
            >()
        );
        return scope.assert.collect();
    })
]);
