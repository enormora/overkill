import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import {
    moduleBenchmark,
    type BenchmarkContext,
    type MeasuredModuleImport,
    type ModuleMeasure
} from './bench.entry-point.ts';

declare const context: BenchmarkContext<ModuleMeasure>;

export const testNode = suite('module benchmark types', [
    test('measures imports instead of functions', function (scope) {
        moduleBenchmark({
            title: 'import',
            timeline: { maximumEvents: 64 },
            async run(importContext) {
                scope.assert(types.equal<IsEqual<typeof importContext, BenchmarkContext<ModuleMeasure>>, true>());
                const imported = await importContext.measure({ kind: 'import', url: new URL(import.meta.url) });
                scope.assert(types.equal<IsEqual<typeof imported, MeasuredModuleImport>, true>());
                return imported.metrics;
            },
            budgets: { durationMicroseconds: { maximum: 1 } }
        });
        return scope.assert.collect();
    }),
    test('preserves the return types of timeline spans', function (scope) {
        const synchronous = context.timeline.span('synchronous', function () {
            return 'value';
        });
        const pending = context.timeline.span('asynchronous', async function () {
            return 1;
        });
        scope.assert(types.equal<typeof synchronous, string>());
        scope.assert(types.equal<IsEqual<typeof pending, Promise<number>>, true>());
        return scope.assert.collect();
    })
]);
