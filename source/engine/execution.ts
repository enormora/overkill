import type { TestPlan } from '../test-backbone/test-plan.ts';
import { withPreparedBodyPlan } from './body-reference-plan.ts';
import type {
    ExecuteExecution as ExecuteExecutionDefinition,
    ExecuteOptions as ExecuteOptionsDefinition
} from './execution-options.ts';
import {
    withPreparedExecution,
    type ExecuteDependencies as PreparationDependencies,
    type PreparedExecution
} from './execution-preparation.ts';
import { throwWithCleanupErrors } from './execution-result.ts';
import { executeRun } from './execution-run-reporting.ts';
import {
    rejectFamilyExecution,
    type CollectedFamilyRun,
    type FamilyExecuteOptions,
    type FamilyExecutionRequest
} from './family-run.ts';
import { createReporterDisposal } from './reporter-dispatcher.ts';
import type { RunResult } from './run-result.ts';

export type ExecuteDependencies = PreparationDependencies;

export type ExecuteExecution = ExecuteExecutionDefinition;
export type ExecuteOptions = ExecuteOptionsDefinition;

export type RuntimeExecute = (testPlan: TestPlan, options?: ExecuteOptions) => Promise<RunResult>;

export type Execute = {
    (run: CollectedFamilyRun, options: FamilyExecuteOptions): Promise<RunResult>;
    (testPlan: TestPlan, options?: ExecuteOptions): Promise<RunResult>;
};

export type ExecutionDriver = (
    input: FamilyExecutionRequest | TestPlan,
    options?: ExecuteOptions
) => Promise<RunResult>;

async function executeWithReporterDelivery(
    prepared: PreparedExecution,
    testPlan: TestPlan,
    family: FamilyExecutionRequest | null
): Promise<RunResult> {
    const reporterDelivery = await prepared.dependencies.reporterDispatcher.createDelivery(
        prepared.options.reporters,
        prepared.options.outputRenderer
    );
    const reporterDisposal = createReporterDisposal(reporterDelivery.disposeReporters);
    try {
        return await prepared.globalErrorObserver.runBoundary(async function runObservedExecution() {
            return await executeRun({
                context: { dependencies: prepared.dependencies, reporterDelivery },
                options: prepared.options,
                reporterDisposal,
                testPlan,
                family
            });
        });
    } catch (error: unknown) {
        return await throwWithCleanupErrors(error, reporterDisposal.disposeOnce);
    }
}

function validateAnalysisOptions(options: ExecuteOptions): void {
    const runtimePolicies = [
        options.runtimePolicy,
        options.timeoutPolicy,
        options.processBudgets,
        options.processUsageTracker
    ];
    if (
        runtimePolicies.some(function enabled(value) {
            return value !== null && value !== undefined;
        }) || Object.hasOwn(options, 'propertyRun')
    ) {
        throw new TypeError('Analysis execution does not support runtime execution policy.');
    }
}

function familyExecuteOptions(family: FamilyExecutionRequest, options: ExecuteOptions | undefined): ExecuteOptions {
    if (options === undefined) {
        throw new TypeError('Collected family execution requires execution options.');
    }
    const { features } = family.family;
    if (options.retryPolicy !== null && !features.profileOptions.includes('retries')) {
        throw new TypeError('The selected family does not support retries.');
    }
    if (features.execution === 'analysis') {
        validateAnalysisOptions(options);
    }
    return { ...options, runFacts: { ...options.runFacts, family: family.run.facts } };
}

function isFamilyExecution(input: FamilyExecutionRequest | TestPlan): input is FamilyExecutionRequest {
    return Object.hasOwn(input, 'run');
}

const ordinaryFamilies: ReadonlySet<string | null> = new Set([
    null,
    'microtest',
    'integration',
    'property',
    'benchmark'
]);

function validateRuntimePlan(plan: TestPlan): void {
    for (const testCase of plan.cases) {
        if (testCase.execution.kind !== 'skip' && !ordinaryFamilies.has(testCase.testFamily)) {
            throw new TypeError(`Case requires explicit preparation for family "${testCase.testFamily}".`);
        }
    }
}

async function executeResolvedPlan(
    dependencies: ExecuteDependencies,
    testPlan: TestPlan,
    family: FamilyExecutionRequest | null,
    options: ExecuteOptions | undefined
): Promise<RunResult> {
    return await withPreparedExecution(
        dependencies,
        family === null ? options : familyExecuteOptions(family, options),
        testPlan,
        async function deliver(prepared) {
            return await executeWithReporterDelivery(prepared, testPlan, family);
        }
    );
}

export function createExecute(dependencies: ExecuteDependencies): ExecutionDriver {
    return async function execute(input, options) {
        const { family, testPlan } = isFamilyExecution(input)
            ? { family: input, testPlan: input.run.testPlan }
            : { family: null, testPlan: input };
        if (family === null) {
            validateRuntimePlan(testPlan);
        }

        async function executeResolved(): Promise<RunResult> {
            return await withPreparedBodyPlan(testPlan, family?.signal ?? null, async function executeBodies(resolved) {
                return await executeResolvedPlan(dependencies, resolved, family, options);
            });
        }
        try {
            return await executeResolved();
        } catch (error: unknown) {
            return await rejectFamilyExecution(error, family);
        }
    };
}
