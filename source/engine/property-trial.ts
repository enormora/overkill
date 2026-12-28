import type { AssertionResult, AssertAssertionNode } from '../assertion-protocol/assertion-node.ts';
import { isPropertyTermination } from './property-control-error.ts';
import { propertyTrialEvaluator } from './property-trial-evaluation.ts';
import type { AssertionRecorder } from './assertion-recorder.ts';
import {
    propertyReplayWitness,
    propertyScope,
    type PropertyRunContext
} from './property-execution-host.ts';
import type { TestBody, TestScope } from './test-scope.ts';
import { CaseRunnerError, type RunnerError } from './runner-error.ts';
import type { PropertyCaseEvidence } from './test-result.ts';
import type { TestPlanCase } from './test-plan.ts';

type PropertyBoundaryContext = {
    readonly signal: AbortSignal;
    readonly caseSignal: AbortSignal;
    readonly locations: TestPlanCase['definitionLocations'];
};

async function resolvePropertyBoundary(
    evaluate: () => Promise<AssertAssertionNode>,
    context: PropertyBoundaryContext
): Promise<AssertAssertionNode> {
    try {
        return await evaluate();
    } catch (error: unknown) {
        if (context.signal.aborted && !context.caseSignal.aborted && error === context.signal.reason) {
            return {
                check: 'fail',
                message: 'Property invocation canceled after a scope-contract violation.',
                source: 'assert',
                sourceLocations: context.locations
            };
        }
        throw error;
    }
}

type PropertyCaseBody = {
    readonly body: TestBody;
    readonly scope: TestScope;
    readonly run: PropertyRunContext;
    readonly recorder: AssertionRecorder;
    readonly onPropertyUpdate: (property: PropertyCaseEvidence) => Promise<void>;
    readonly takeTrialErrors: () => readonly RunnerError[];
};

function assertOrdinaryPropertyRun(run: PropertyRunContext): void {
    if (propertyReplayWitness(run) !== null) {
        throw new CaseRunnerError('Witness replay requires a resolved property declaration.', {
            subtype: 'witness-replay',
            cause: null
        });
    }
}

function matchesReplayDeclaration(target: 'forall' | 'property-value', declaration: 'nested' | 'property'): boolean {
    const expected = target === 'property-value' ? 'property' : 'nested';
    return expected === declaration;
}

export function runPropertyCaseBody(
    testCase: TestPlanCase,
    context: PropertyCaseBody
): AssertionResult | Promise<AssertionResult> {
    const { execution } = testCase;
    const { scope, body, recorder } = context;
    if (execution.kind !== 'body' || execution.bodyMode !== 'property' || execution.policy.kind !== 'resolved') {
        assertOrdinaryPropertyRun(context.run);
        return body(scope);
    }
    const witness = propertyReplayWitness(context.run);
    if (witness !== null && !matchesReplayDeclaration(witness.target.kind, execution.definition.kind)) {
        throw new CaseRunnerError('Witness target does not match the current property declaration kind.', {
            subtype: 'witness-replay',
            cause: null
        });
    }
    return body(propertyScope(scope, {
        scope,
        policy: execution.policy.policy,
        ...context.run,
        workId: testCase.workId,
        async recordEvidence(evidence) {
            if (recorder.recordPropertyEvidence(evidence)) {
                await context.onPropertyUpdate({ invocations: recorder.propertyEvidence() });
            }
        },
        evaluateTrial: propertyTrialEvaluator(testCase, context),
        async recordBoundary(evaluate, signal) {
            const pending = recorder.recordPendingAssert();
            try {
                const assertion = await resolvePropertyBoundary(evaluate, {
                    signal,
                    caseSignal: scope.signal,
                    locations: testCase.definitionLocations
                });
                recorder.interruption.throwIfAborted();
                pending.resolve(assertion);
                return assertion;
            } catch (error: unknown) {
                if (
                    isPropertyTermination(error) && error.result.contractFailures.length > 0 &&
                    !recorder.interruption.aborted
                ) {
                    pending.discard();
                    recorder.retainContractFailures(error.result.contractFailures);
                }
                throw error;
            }
        }
    }, recorder.assertRecording));
}
