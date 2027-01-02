import { describeCaseProblem, type CaseId, type RuntimeId, type WorkId } from './identity.ts';
import { reachableResourceGraph } from './reachable-resources.ts';
import { isBodyReference } from './test-body.ts';
import type {
    TestBodyLeafRuntimeSummary,
    TestBodyResourceAttachments,
    TestBodyResourceSummary,
    TestBodyRuntimeSummary
} from './test-body-resource-attachment.ts';
import type { TestPlanCase, TestPlanCaseExecution } from './test-plan.ts';

export class BodyPlacementError extends TypeError {
    public constructor(message: string, options: Readonly<ErrorOptions>) {
        super(message, options);
        this.name = 'BodyPlacementError';
    }
}

function rejectPlacement(caseId: CaseId, problem: string): never {
    throw new BodyPlacementError(describeCaseProblem(caseId, problem), { cause: null });
}

function providesDocument(runtime: Pick<RuntimeId, 'bodyTarget'>): boolean {
    return runtime.bodyTarget === 'browser-document';
}

export function runsInBrowserDocument(work: WorkId): boolean {
    return work.runtimes.some(providesDocument);
}

function conflictMessage(documentRuntime: RuntimeId, conflicting: RuntimeId): string {
    const names = `"${documentRuntime.name}" and "${conflicting.name}"`;
    return providesDocument(conflicting)
        ? `Runtimes ${names} each run test bodies in their own browser document. A test can use only one of them.`
        : `Runtimes ${names} run test bodies in a browser document and on the host. A test can use only one of them.`;
}

function assertSingleTarget(documentRuntime: RuntimeId, testCase: TestPlanCase): void {
    const conflicting = testCase.workId.runtimes.find(function declaresAnotherTarget(runtime) {
        return runtime !== documentRuntime && runtime.bodyTarget !== null;
    });
    if (conflicting !== undefined) {
        rejectPlacement(testCase.id, conflictMessage(documentRuntime, conflicting));
    }
}

function unsupportedBodyKind(execution: TestPlanCaseExecution): string | null {
    if (execution.kind === 'skip') {
        return null;
    }
    if (execution.bodyMode === 'benchmark') {
        return 'benchmarks';
    }
    if (execution.bodyMode === 'property') {
        return 'property tests';
    }
    return isBodyReference(execution.body) ? 'referenced test bodies' : null;
}

function assertSupportedBodyKind(documentRuntime: RuntimeId, testCase: TestPlanCase): void {
    const unsupported = unsupportedBodyKind(testCase.execution);
    if (unsupported !== null) {
        const placement = `Runtime "${documentRuntime.name}" runs test bodies in a browser document`;
        rejectPlacement(testCase.id, `${placement}, which does not support ${unsupported}.`);
    }
}

export function leafRuntimes(runtime: TestBodyRuntimeSummary): readonly TestBodyLeafRuntimeSummary[] {
    return runtime.kind === 'runtime-matrix'
        ? runtime.variants.map(function variantRuntime(variant) {
            return variant.runtime;
        })
        : [ runtime ];
}

export function attachedDocumentRuntime(attachments: TestBodyResourceAttachments): TestBodyLeafRuntimeSummary | null {
    return attachments.runtimeGraphs.flatMap(leafRuntimes).find(providesDocument) ?? null;
}

function resourcesAcquiredByBody(attachments: TestBodyResourceAttachments): readonly TestBodyResourceSummary[] {
    const runtimeResources = attachments.runtimeGraphs.flatMap(leafRuntimes).flatMap(
        function resourcesBesideDocument(runtime) {
            return providesDocument(runtime) ? [] : runtime.resources;
        }
    );
    const names = [ ...attachments.directResources, ...runtimeResources ].map(function attachedName(resource) {
        return resource.resourceName;
    });
    return reachableResourceGraph(attachments.resourceGraph, names);
}

function assertSupportedResources(documentRuntime: RuntimeId, testCase: TestPlanCase): void {
    const shared = resourcesAcquiredByBody(testCase.resourceAttachments).find(function outlivesCase(resource) {
        return resource.scope !== 'per-case';
    });
    if (shared !== undefined) {
        const placement = `Runtime "${documentRuntime.name}" runs test bodies in a browser document`;
        const resource = `Resource "${shared.name}" is ${shared.scope}.`;
        rejectPlacement(testCase.id, `${placement}, where only per-case resources are supported. ${resource}`);
    }
}

export function assertSupportedBodyPlacement(testCase: TestPlanCase): void {
    const documentRuntime = testCase.workId.runtimes.find(providesDocument);
    if (documentRuntime !== undefined) {
        assertSingleTarget(documentRuntime, testCase);
        assertSupportedBodyKind(documentRuntime, testCase);
        assertSupportedResources(documentRuntime, testCase);
    }
}
