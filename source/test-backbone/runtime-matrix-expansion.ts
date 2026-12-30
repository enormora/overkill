import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import { assertSupportedBodyPlacement } from './body-placement.ts';
import type { RuntimeId } from './identity.ts';
import { reachableResourceGraph } from './reachable-resources.ts';
import type {
    TestBodyResourceAttachments,
    TestBodyLeafRuntimeSummary,
    TestBodyRuntimeMatrixSummary,
    TestBodyRuntimeMatrixVariantSummary,
    TestBodyRuntimeSummary
} from './test-body-resource-attachment.ts';
import type { TestPlan, TestPlanCase } from './test-plan.ts';

type RuntimeMatrixAttachment = Extract<TestBodyRuntimeSummary, { readonly kind: 'runtime-matrix'; }>;
type RuntimeSelection = {
    readonly runtimeGraph: TestBodyRuntimeSummary;
    readonly runtimeId: RuntimeId;
};
type RuntimeSelectionCombination = readonly RuntimeSelection[];

function compareRuntimeIdNames(left: RuntimeId, right: RuntimeId): number {
    return left.name.localeCompare(right.name);
}

function sortedRuntimeIds(runtimeIds: readonly RuntimeId[]): readonly RuntimeId[] {
    return runtimeIds.toSorted(compareRuntimeIdNames);
}

function scenarioBindings(runtime: TestBodyLeafRuntimeSummary): Readonly<Record<string, string>> {
    return Object.freeze(Object.fromEntries(runtime.scenarioBindings.map(function scenarioBinding(binding) {
        return [ binding.name, binding.value ];
    })));
}

function runtimeId(runtime: TestBodyLeafRuntimeSummary): RuntimeId {
    return {
        bodyTarget: runtime.bodyTarget,
        dimensions: runtime.dimensions,
        name: runtime.name,
        scenarios: scenarioBindings(runtime),
        variantId: null
    };
}

function runtimeResourceNames(runtime: TestBodyRuntimeSummary): readonly string[] {
    return runtime.kind === 'runtime-matrix'
        ? runtime.variants.flatMap(function variantResourceNames(runtimeVariant) {
            return runtimeVariant.runtime.resources.map(function runtimeResourceName(resource) {
                return resource.resourceName;
            });
        })
        : runtime.resources.map(function runtimeResourceName(resource) {
            return resource.resourceName;
        });
}

function runtimeVariantId(
    matrix: TestBodyRuntimeMatrixSummary,
    variant: TestBodyRuntimeMatrixVariantSummary
): RuntimeId {
    return {
        bodyTarget: variant.runtime.bodyTarget,
        dimensions: variant.runtime.dimensions,
        name: matrix.name,
        scenarios: scenarioBindings(variant.runtime),
        variantId: variant.id
    };
}

function leafRuntimeSelection(runtime: TestBodyLeafRuntimeSummary): RuntimeSelection {
    return {
        runtimeGraph: runtime,
        runtimeId: runtimeId(runtime)
    };
}

function matrixRuntimeSelections(matrix: RuntimeMatrixAttachment): readonly RuntimeSelection[] {
    return matrix.variants.map(function variantSelection(variant) {
        return {
            runtimeGraph: {
                kind: 'runtime-matrix',
                name: matrix.name,
                resources: variant.runtime.resources,
                variants: [ variant ]
            },
            runtimeId: runtimeVariantId(matrix, variant)
        };
    });
}

function runtimeSelections(runtime: TestBodyRuntimeSummary): readonly RuntimeSelection[] {
    return runtime.kind === 'runtime-matrix' ? matrixRuntimeSelections(runtime) : [ leafRuntimeSelection(runtime) ];
}

function combineSelections(
    left: readonly RuntimeSelectionCombination[],
    right: readonly RuntimeSelection[]
): readonly RuntimeSelectionCombination[] {
    return left.flatMap(function appendRight(leftCombination) {
        return right.map(function appendSelection(selection) {
            return [ ...leftCombination, selection ];
        });
    });
}

function runtimeSelectionCombinations(
    runtimes: readonly TestBodyRuntimeSummary[]
): readonly RuntimeSelectionCombination[] {
    return runtimes.reduce<readonly RuntimeSelectionCombination[]>(function addRuntime(combinations, runtime) {
        return combineSelections(combinations, runtimeSelections(runtime));
    }, [ [] ]);
}

function selectedRuntimeGraphs(
    combination: RuntimeSelectionCombination
): readonly TestBodyRuntimeSummary[] {
    return combination.map(function selectedRuntime(selection) {
        return selection.runtimeGraph;
    });
}

function selectedResourceNames(
    attachments: TestBodyResourceAttachments,
    combination: RuntimeSelectionCombination
): readonly string[] {
    return [
        ...attachments.directResources.map(function directResourceName(resource) {
            return resource.resourceName;
        }),
        ...selectedRuntimeGraphs(combination).flatMap(runtimeResourceNames)
    ];
}

function attachmentsForVariant(
    attachments: TestBodyResourceAttachments,
    combination: RuntimeSelectionCombination
): TestBodyResourceAttachments {
    const runtimeGraphs = selectedRuntimeGraphs(combination);

    return {
        directResources: attachments.directResources,
        resourceGraph: reachableResourceGraph(
            attachments.resourceGraph,
            selectedResourceNames(attachments, combination)
        ),
        runtimeGraphs
    };
}

function expandCase(testCase: TestPlanCase): readonly TestPlanCase[] {
    const combinations = runtimeSelectionCombinations(testCase.resourceAttachments.runtimeGraphs);

    if (combinations.length === 1 && combinations[0]?.length === 0) {
        return [ testCase ];
    }

    return combinations.map(function variantCase(combination) {
        const expanded: TestPlanCase = {
            ...testCase,
            resourceAttachments: attachmentsForVariant(testCase.resourceAttachments, combination),
            workId: {
                familyVariant: testCase.workId.familyVariant,
                case: testCase.id,
                runtimes: sortedRuntimeIds(combination.map(function selectedRuntime(selection) {
                    return selection.runtimeId;
                })),
                workload: testCase.workId.workload
            }
        };
        assertSupportedBodyPlacement(expanded);
        return expanded;
    });
}

function expandCases(cases: NonEmptyReadonlyArray<TestPlanCase>): NonEmptyReadonlyArray<TestPlanCase> {
    const [ firstCase, ...remainingCases ] = cases;
    const [ firstExpandedCase = firstCase, ...remainingExpandedCases ] = expandCase(firstCase);

    return [
        firstExpandedCase,
        ...remainingExpandedCases,
        ...remainingCases.flatMap(expandCase)
    ];
}

export function expandRuntimeMatrices(testPlan: TestPlan): TestPlan {
    return {
        ...testPlan,
        cases: expandCases(testPlan.cases),
        discoveredCases: expandCases(testPlan.discoveredCases)
    };
}
