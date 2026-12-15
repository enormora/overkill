import { createEngine, type TestPlan } from '../packages/engine/engine.entry-point.ts';
import type { TestPlanSelectionOptions } from '../run/test-plan-selection.ts';

export function discoveredSelectionPlan(): TestPlan {
    const engine = createEngine();
    return engine.createTestPlan(engine.createRoot({
        title: 'selection',
        annotations: {},
        controls: {},
        children: [ 'first', 'second', 'third' ].map(function authoredCase(title) {
            return engine.createTestCase({
                title,
                annotations: {},
                controls: {},
                definitionLocations: [ { kind: 'unknown' } ],
                body() {
                    throw new Error('Planning must not invoke bodies.');
                }
            });
        })
    }));
}

export const seededSelectionOptions: TestPlanSelectionOptions = {
    selection: { kind: 'all' },
    order: 'seeded',
    seed: { value: 42n },
    shard: { index: 1, total: 1 }
};
