import type { PropertyPolicy } from '../test-backbone/property-node.ts';
import type { TestPlan } from '../test-backbone/test-plan.ts';
import { expandRuntimeMatrices } from '../test-backbone/runtime-matrix-expansion.ts';
import { resolveTestPlanPropertyPolicy } from './property-plan.ts';
import { resolvedPlanLocations } from './test-plan-locations.ts';
import { calibrationCapturePlan } from './benchmark-calibration-plan.ts';

type PropertyRunPolicy = { readonly policy: PropertyPolicy; readonly timeoutMilliseconds: number; };

export type TestPlanCollectionPolicy = {
    readonly runtimeMatrices: boolean;
    readonly benchmarkCalibration: boolean;
    readonly property: PropertyRunPolicy | null;
};

function applyPlanCollectionPolicy(plan: TestPlan, policy: TestPlanCollectionPolicy | null): TestPlan {
    if (policy === null) {
        return plan;
    }
    const runtimePlan = policy.runtimeMatrices ? expandRuntimeMatrices(plan) : plan;
    const expanded = policy.benchmarkCalibration ? calibrationCapturePlan(runtimePlan, true) : runtimePlan;
    const { property } = policy;
    return property === null
        ? expanded
        : resolveTestPlanPropertyPolicy(expanded, {
            propertyPolicy: property.policy,
            timeoutMilliseconds: property.timeoutMilliseconds
        });
}

export function collectTestPlan(plan: TestPlan, policy: TestPlanCollectionPolicy | null): TestPlan {
    return resolvedPlanLocations(applyPlanCollectionPolicy(plan, policy));
}
