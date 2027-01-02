import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import { messageWithReasons } from '../compare/failure-reasons.ts';
import { describeCaseProblem, type CaseId } from '../test-backbone/identity.ts';
import type { PropertyPolicy } from '../test-backbone/property-node.ts';
import type { TestPlan, TestPlanCase } from '../test-backbone/test-plan.ts';
import { resolvePropertyPolicy } from './property-policy.ts';

export class PropertyPlanError extends TypeError {
    public constructor(message: string, options: Readonly<ErrorOptions>) {
        super(message, options);
        this.name = 'PropertyPlanError';
    }
}

function rejectPropertyCase(id: CaseId, problem: string, cause: unknown): never {
    throw new PropertyPlanError(describeCaseProblem(id, problem), { cause });
}

export function validatePropertyControls(
    testCase: Pick<TestPlanCase, 'controls' | 'id'>,
    softMilliseconds: number
): void {
    const { controls: { capture, timeoutMilliseconds }, id } = testCase;
    if (capture !== null) {
        rejectPropertyCase(id, 'Run profile "property" cannot run test cases with authored capture controls.', null);
    }
    if (
        timeoutMilliseconds !== null &&
        (!Number.isSafeInteger(timeoutMilliseconds) || timeoutMilliseconds <= 0 ||
            timeoutMilliseconds > softMilliseconds)
    ) {
        const limit = `expected positive safe integer <= ${softMilliseconds}.`;
        rejectPropertyCase(
            id,
            `Run profile "property" cannot run test case timeoutMilliseconds ${timeoutMilliseconds}; ${limit}`,
            null
        );
    }
}

function requiresPropertyDeclaration(testCase: TestPlanCase): boolean {
    return testCase.testFamily === 'property' && testCase.execution.kind !== 'skip';
}

export type PropertyCollectionPolicy = {
    readonly propertyPolicy: PropertyPolicy;
    readonly timeoutMilliseconds: number;
};

function resolvePropertyExecution(testCase: TestPlanCase, defaults: PropertyPolicy): TestPlanCase {
    const { execution } = testCase;
    if (execution.kind !== 'body' || execution.bodyMode !== 'property') {
        if (requiresPropertyDeclaration(testCase)) {
            rejectPropertyCase(testCase.id, 'Property test case requires a collected property declaration.', null);
        }
        return testCase;
    }
    try {
        const policy = resolvePropertyPolicy(defaults, execution.definition);
        return { ...testCase, execution: { ...execution, policy: { kind: 'resolved', policy } } };
    } catch (error: unknown) {
        return rejectPropertyCase(testCase.id, messageWithReasons('Invalid property policy', error), error);
    }
}

function resolvePropertyCase(testCase: TestPlanCase, settings: PropertyCollectionPolicy): TestPlanCase {
    validatePropertyControls(testCase, settings.timeoutMilliseconds);
    return resolvePropertyExecution(testCase, settings.propertyPolicy);
}

export function resolveTestPlanPropertyPolicy(
    testPlan: TestPlan,
    settings: PropertyCollectionPolicy
): TestPlan {
    function resolveCases(cases: NonEmptyReadonlyArray<TestPlanCase>): NonEmptyReadonlyArray<TestPlanCase> {
        return [
            resolvePropertyCase(cases[0], settings),
            ...cases.slice(1).map(function resolveCase(testCase) {
                return resolvePropertyCase(testCase, settings);
            })
        ];
    }
    return {
        ...testPlan,
        discoveredCases: resolveCases(testPlan.discoveredCases),
        cases: resolveCases(testPlan.cases)
    };
}
