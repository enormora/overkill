import { createAssertionRecorder, type AssertionRecorder } from './assertion-recorder.ts';
import { bodyResultContext, completedBody, failedBody } from './case-body-execution.ts';
import type { PropertyExecutionHost, PropertyRunContext, PropertyTrialResult } from './property-execution-host.ts';
import { classifyPropertyTrialWithAssertionCount, propertyTrialWithPolicyErrors } from './property-trial-outcome.ts';
import type { RunnerError } from './runner-error.ts';
import type { TestPlanCase } from './test-plan.ts';
import type { TestBody, TestScope } from './test-scope.ts';
import { createPropertyTrialScope } from './test-scope-lifecycle.ts';

type TrialExecution = {
    readonly testCase: TestPlanCase;
    readonly scope: TestScope;
    readonly runTrialScope: ReturnType<typeof createPropertyTrialScope>;
    readonly owner: AssertionRecorder;
};
type PropertyTrialIdentity = NonNullable<AssertionRecorder['origin']['trial']>;

async function evaluatePropertyTrial(
    execution: TrialExecution,
    body: TestBody,
    identity: PropertyTrialIdentity,
    cancellation: AbortSignal
): Promise<PropertyTrialResult> {
    const { testCase, scope, runTrialScope, owner } = execution;
    const recorder = createAssertionRecorder({ ...owner.origin, trial: identity });
    const { cleanup, completion } = await runTrialScope(
        recorder,
        body,
        {
            parent: scope.signal,
            cancellation,
            ownerInterruption: owner.interruption,
            afterCleanup: scope.yieldToNextTurn
        }
    );
    recorder.close('settled');
    recorder.publish();
    const context = bodyResultContext(recorder, testCase, cleanup, []);
    return classifyPropertyTrialWithAssertionCount(
        completion.kind === 'returned'
            ? completedBody({ assertionResult: completion.value, context })
            : failedBody({ context, error: completion.error, testCase }),
        recorder.validateAssertionCount
    );
}

type PropertyTrialContext = {
    readonly scope: TestScope;
    readonly run: PropertyRunContext;
    readonly recorder: AssertionRecorder;
    readonly takeTrialErrors: () => readonly RunnerError[];
};

export function propertyTrialEvaluator(
    testCase: TestPlanCase,
    context: PropertyTrialContext
): PropertyExecutionHost['evaluateTrial'] {
    const { recorder, scope } = context;
    const runTrialScope = createPropertyTrialScope({ seed: context.run.seed, work: testCase.workId });
    const execution = { testCase, scope, runTrialScope, owner: recorder };
    let unlabelledTrial = 0;
    return async function evaluateTrial(...[ trial, signal, coordinate ]) {
        recorder.assertRecording('start a property trial');
        const identity: PropertyTrialIdentity = coordinate === undefined
            ? { kind: 'unlabelled-trial', index: unlabelledTrial }
            : { kind: 'property', ...coordinate };
        if (coordinate === undefined) {
            unlabelledTrial += 1;
        }
        const result = await evaluatePropertyTrial(execution, trial, identity, signal);
        return propertyTrialWithPolicyErrors(result, context.takeTrialErrors());
    };
}
