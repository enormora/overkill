import pLimit from 'p-limit';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { ReportedCase } from './case-attempt-context.ts';
import { executeCase } from './case-attempt-sequence.ts';
import { observeConcurrentResourceLeaks } from './execution-async-leak-policy.ts';
import {
    testExecutionWallTimeMicroseconds,
    type ExecutedTestPlan,
    type ExecuteTestPlanCasesInput
} from './execution-case-batch.ts';
import type { NormalizedExecuteOptions } from './execution-options.ts';
import {
    createReporterEventQueue,
    reportSuiteTransition,
    reportTestStart,
    type ReporterEventQueue
} from './reporter-event-queue.ts';
import { reportRunnerErrorEvents, unreportedRunnerErrors } from './runner-error-reporting.ts';
import type { PerTestResult, RunnerError } from './run-result.ts';

type ConcurrentCaseExecution = {
    readonly endReporterErrors: readonly RunnerError[];
    readonly perTest: readonly PerTestResult[];
    readonly reportedRunnerErrors: readonly RunnerError[];
    readonly runnerErrors: readonly RunnerError[];
    readonly startReporterErrors: readonly RunnerError[];
    readonly testExecutionWallTimeMicroseconds: number;
};

type ConcurrentCaseStartReporter = {
    readonly finish: () => Promise<readonly RunnerError[]>;
    readonly start: (testCase: TestPlanCase, canStart: () => boolean) => Promise<boolean>;
};

type CaseAdmission = <Value>(run: () => Promise<Value>) => Promise<Value>;
type ConcurrentExecuteExecution = Extract<
    NormalizedExecuteOptions['execution'],
    { readonly mode: 'concurrent-in-process'; }
>;

type ExecuteConcurrentCasesInput = ExecuteTestPlanCasesInput & {
    readonly options: NormalizedExecuteOptions & { readonly execution: ConcurrentExecuteExecution; };
    readonly reportQueue: ReporterEventQueue;
};

function createConcurrentCaseStartReporter(reportQueue: ReporterEventQueue): ConcurrentCaseStartReporter {
    let currentSuitePath: TestPlanCase['suitePath'] = [];
    const admitStartReport = pLimit(1);
    const reporterErrors: RunnerError[] = [];

    return {
        async finish() {
            await admitStartReport(async function waitForStartReports() {
                return undefined;
            });
            reporterErrors.push(...await reportSuiteTransition(reportQueue, currentSuitePath, []));

            return reporterErrors;
        },
        async start(testCase, canStart) {
            return await admitStartReport(async function reportAdmittedCaseStart() {
                if (!canStart()) {
                    return false;
                }

                const previousSuitePath = currentSuitePath;

                currentSuitePath = testCase.suitePath;
                const errors = [
                    ...await reportSuiteTransition(
                        reportQueue,
                        previousSuitePath,
                        testCase.suitePath
                    ),
                    ...await reportTestStart(testCase, 0, reportQueue)
                ];

                reporterErrors.push(...errors);

                return true;
            });
        }
    };
}

function createCaseAdmission(maxConcurrency: number | 'unlimited'): CaseAdmission {
    if (maxConcurrency === 'unlimited') {
        return async function admitEveryCase<Value>(run: () => Promise<Value>): Promise<Value> {
            return await run();
        };
    }

    const admit = pLimit(maxConcurrency);

    return async function admitBoundedCase<Value>(run: () => Promise<Value>): Promise<Value> {
        return await admit(run);
    };
}

async function executeStartedConcurrentCase(
    input: ExecuteConcurrentCasesInput,
    testCase: TestPlanCase
): Promise<ReportedCase> {
    const { lifecycle } = input.supervision;
    if (lifecycle !== null) {
        await lifecycle.enter(testCase);
    }
    const executed = await executeCase({
        attempt: 0,
        context: { ...input.context, reporterDelivery: input.reportQueue },
        options: input.options,
        supervision: input.supervision,
        testCase
    }, true);
    const errors = Array.from(new Set([ ...executed.runnerErrors, ...input.supervision.runnerErrors ]));
    if (lifecycle !== null && await lifecycle.complete(executed.result, errors) === 'stop') {
        input.supervision.stopAcceptingCases();
    }
    return executed;
}

function canStartConcurrentCase(input: ExecuteConcurrentCasesInput): boolean {
    const blocked = [
        input.context.dependencies.globalErrorObserver.hasFatalError(),
        !input.supervision.acceptsNewCases()
    ];

    return !blocked.includes(true);
}

async function executeConcurrentCases(input: ExecuteConcurrentCasesInput): Promise<ConcurrentCaseExecution> {
    const { execution } = input.options;

    const admitCase = createCaseAdmission(execution.maxConcurrency);
    const startReporter = createConcurrentCaseStartReporter(input.reportQueue);
    const caseExecutions = input.testPlan.cases.map(async function scheduleConcurrentCase(testCase) {
        return admitCase(async function executeAdmittedCase() {
            const started = await startReporter.start(testCase, function checkCaseAdmission() {
                return canStartConcurrentCase(input);
            });

            return started ? await executeStartedConcurrentCase(input, testCase) : null;
        });
    });
    const scheduledCases = await Promise.all(caseExecutions);
    const executedCases = scheduledCases.filter(function isExecutedCase(
        executedCase
    ): executedCase is NonNullable<typeof executedCase> {
        return executedCase !== null;
    });

    return {
        endReporterErrors: executedCases.flatMap(function toReporterErrors(executedCase) {
            return executedCase.reporterErrors;
        }),
        perTest: executedCases.map(function toPerTest(executedCase) {
            return executedCase.result;
        }),
        reportedRunnerErrors: executedCases.flatMap(function toRunnerErrors(executedCase) {
            return executedCase.runnerErrors;
        }),
        runnerErrors: input.supervision.runnerErrors,
        startReporterErrors: await startReporter.finish(),
        testExecutionWallTimeMicroseconds: testExecutionWallTimeMicroseconds(
            executedCases.map(function toWindow(executedCase) {
                return executedCase.executionWindow;
            })
        )
    };
}

export async function executeConcurrentTestPlanCases(
    input: ExecuteTestPlanCasesInput,
    execution: ConcurrentExecuteExecution
): Promise<ExecutedTestPlan> {
    const observed = await observeConcurrentResourceLeaks(
        input.context.dependencies,
        async function observeConcurrentResources() {
            return await executeConcurrentCases({
                context: input.context,
                options: { ...input.options, execution },
                reportQueue: createReporterEventQueue(input.context.reporterDelivery),
                supervision: input.supervision,
                testPlan: input.testPlan
            });
        }
    );
    const concurrentCaseExecution = observed.result;
    const activeLeakError = observed.runnerError;
    const runnerErrors = activeLeakError === null
        ? concurrentCaseExecution.runnerErrors
        : [ ...concurrentCaseExecution.runnerErrors, activeLeakError ];
    const pendingRunnerErrors = unreportedRunnerErrors(runnerErrors, concurrentCaseExecution.reportedRunnerErrors);
    const pendingRunnerErrorNotifications = await reportRunnerErrorEvents(
        input.context.reporterDelivery,
        pendingRunnerErrors
    );

    return {
        stoppedByPolicy: false,
        perTest: concurrentCaseExecution.perTest,
        reporterErrors: [
            ...concurrentCaseExecution.startReporterErrors,
            ...runnerErrors,
            ...pendingRunnerErrorNotifications,
            ...concurrentCaseExecution.endReporterErrors
        ],
        testExecutionWallTimeMicroseconds: concurrentCaseExecution.testExecutionWallTimeMicroseconds
    };
}
