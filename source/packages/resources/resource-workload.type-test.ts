import { suite, test } from '../test/test.entry-point.ts';
import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import {
    defineResource,
    defineLocalServiceResource,
    type WorkloadParameters,
    type ResourceProjectionPayload,
    type ResourceProjectionContext,
    type ResourceHandle
} from './resources.entry-point.ts';

const packageCount = 5;

type PackageParameters = { readonly packages: number; };

function parsePackages(parameters: WorkloadParameters): PackageParameters {
    if (typeof parameters.packages !== 'number') {
        throw new TypeError('Expected a package count.');
    }
    return { packages: parameters.packages };
}

export const testNode = suite('Resource workload inputs and runtime bindings', [
    test('infers workload parameters alongside dependency handles', function (scope) {
        const dependency = defineResource({
            name: 'registry',
            scope: 'per-case',
            requirements: [],
            dispose: null,
            acquire() {
                return 'registry';
            }
        });
        const resource = defineResource({
            name: 'fixture',
            scope: 'per-case',
            requirements: [],
            dependencies: { dependency },
            workload: parsePackages,
            acquire({ workload, dependencies }) {
                scope.assert(types.equal<IsEqual<typeof workload.parameters, PackageParameters>, true>());
                scope.assert(types.equal<typeof dependencies.dependency, string>());
                return workload.parameters.packages;
            },
            dispose(handle, { workload }) {
                scope.assert(types.equal<typeof handle, number>());
                scope.assert(types.equal<IsEqual<typeof workload.parameters, PackageParameters>, true>());
            }
        });
        scope.assert(
            types.equal<
                IsEqual<typeof resource.workload, (parameters: WorkloadParameters) => PackageParameters>,
                true
            >()
        );
        return scope.assert.collect();
    }),
    test('infers workload parameters in local service callbacks', function (scope) {
        defineLocalServiceResource({
            name: 'registry',
            scope: 'per-case',
            requirements: [],
            dependencies: {},
            workload: parsePackages,
            address: { kind: 'loopback', port: 0 },
            start({ workload }) {
                scope.assert(types.equal<IsEqual<typeof workload.parameters, PackageParameters>, true>());
                return workload.parameters.packages;
            },
            ready(handle, { workload }) {
                scope.assert(types.equal<typeof handle, number>());
                scope.assert(types.equal<IsEqual<typeof workload.parameters, PackageParameters>, true>());
                return { url: 'http://localhost', packages: handle };
            },
            dispose(handle, { workload }) {
                scope.assert(types.equal<typeof handle, number>());
                scope.assert(types.equal<IsEqual<typeof workload.parameters, PackageParameters>, true>());
            }
        });
        return scope.assert.collect();
    }),
    test('independent resources expose a null workload', function (scope) {
        defineResource({
            name: 'registry',
            scope: 'per-case',
            requirements: [],
            dispose: null,
            acquire({ workload }) {
                scope.assert(types.equal<typeof workload, null>());
                return 'registry';
            }
        });
        return scope.assert.collect();
    }),
    test('infers workload parameters with projections and acquisition scenarios', function (scope) {
        const fixture = defineResource({
            name: 'fixture',
            scope: 'per-run',
            requirements: [],
            workload: parsePackages,
            scenarios: { registry: { default: 'ready', timing: 'acquire', values: [ 'ready', 'failure' ] } },
            acquire({ workload, scenarios }) {
                scope.assert(types.equal<IsEqual<typeof workload.parameters, PackageParameters>, true>());
                scope.assert(types.equal<typeof scenarios.registry, 'failure' | 'ready'>());
                return workload.parameters.packages;
            },
            dispose(handle, { workload, scenarios }) {
                scope.assert(types.equal<typeof handle, number>());
                scope.assert(types.equal<IsEqual<typeof workload.parameters, PackageParameters>, true>());
                scope.assert(types.equal<typeof scenarios.registry, 'failure' | 'ready'>());
            },
            serializeHandle(handle) {
                return { packages: handle };
            },
            deserializeHandle(payload: PackageParameters) {
                return String(payload.packages);
            }
        });
        scope.assert(types.equal<ResourceHandle<typeof fixture>, string>());
        scope.assert(
            types.equal<
                IsEqual<
                    typeof fixture.deserializeHandle,
                    ((payload: ResourceProjectionPayload, context: ResourceProjectionContext) => string) | undefined
                >,
                true
            >()
        );
        return scope.assert.collect();
    }),
    test('rejects asynchronous workload parsers', function (scope) {
        scope.assert(types.rejectsCall('no-matching-overload'), function () {
            return defineResource({
                name: 'fixture',
                scope: 'per-case',
                requirements: [],
                dispose: null,
                async workload() {
                    return { packages: packageCount };
                },
                acquire() {
                    return packageCount;
                }
            });
        });
        return scope.assert.collect();
    })
]);
