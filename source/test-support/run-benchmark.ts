import {
    createRoot,
    createTestPlan,
    type RunResult,
    type TestCase,
    type TestPlan
} from '../packages/engine/engine.entry-point.ts';
import { acquireUnmanagedComposedResources } from '../packages/test/resource-wrapper-session.ts';
import { runWithManagedLifecycle } from '../resources/managed-resource-lifecycle.ts';
import { createTestEngine } from './create-test-engine.ts';

export async function runBenchmarkPlan(plan: TestPlan): Promise<RunResult> {
    return await runWithManagedLifecycle(
        { acquireComposedResources: acquireUnmanagedComposedResources },
        async function executePlan() {
            return await createTestEngine().execute(plan);
        }
    );
}

export async function runBenchmark(node: TestCase): Promise<RunResult> {
    const root = createRoot({ title: 'root', children: [ node ], annotations: {}, controls: {} });
    return await runBenchmarkPlan(createTestPlan(root));
}
