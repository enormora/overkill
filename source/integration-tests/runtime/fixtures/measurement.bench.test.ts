import { appendFile } from 'node:fs/promises';
import { benchmark } from '../../../packages/bench/bench.entry-point.ts';
import {
    defineResource,
    defineRuntime,
    defineRuntimeMatrix,
    withResource,
    withRuntime
} from '../../../packages/test/resources.entry-point.ts';

type FixtureHandle = { readonly size: number; active: boolean; };
function fixtureHandle(size: number): FixtureHandle {
    return { size, active: false };
}

const fixture = defineResource({
    name: 'workload-fixture',
    scope: 'per-run',
    requirements: [],
    workload(parameters) {
        const { size } = parameters;
        if (typeof size !== 'number') {
            throw new TypeError('Fixture requires workload size.');
        }
        return { size };
    },
    async acquire(context) {
        const size = context.workload?.parameters.size;
        if (typeof size !== 'number') {
            throw new TypeError('Fixture requires workload size.');
        }
        await appendFile('target/measurement-lifecycle.txt', `acquire:${size}\n`);
        return fixtureHandle(size);
    },
    async dispose(handle) {
        await appendFile('target/measurement-lifecycle.txt', `dispose:${handle.size}\n`);
    },
    serializeHandle(handle) {
        return { size: handle.size };
    },
    deserializeHandle(payload) {
        return fixtureHandle(payload.size);
    }
});

const matrix = defineRuntimeMatrix({
    name: 'measurement-runtime',
    variants: {
        first: defineRuntime({
            name: 'measurement-runtime',
            dimensions: { variant: 'first' },
            requirements: [],
            resources: {}
        }),
        second: defineRuntime({
            name: 'measurement-runtime',
            dimensions: { variant: 'second' },
            requirements: [],
            resources: {}
        })
    }
});
export const testNode = benchmark({
    title: 'measurement fixture',
    workloads: [
        { name: 'small', parameters: { size: 1 }, budgets: { size: { minimum: 1, maximum: 1 } } },
        { name: 'large', parameters: { size: 2 }, budgets: { size: { minimum: 2, maximum: 2 } } }
    ],
    diagnosticMetrics: [ 'durationMicroseconds' ],
    run: withRuntime(
        matrix,
        withResource(fixture, function (context) {
            const fixture = context.resources['workload-fixture'];
            if (fixture.active) {
                throw new Error('Previous sample was not cleaned up.');
            }
            fixture.active = true;
            context.cleanup(function () {
                fixture.active = false;
            });
            const measured = context.measure(function () {
                return fixture.size;
            });
            return { size: measured.value, durationMicroseconds: measured.metrics.durationMicroseconds };
        })
    )
});
