import { createStoredValue } from '../stored-value.ts';
import { createCaseAssertionRecorder } from '../test-backbone/case-execution.ts';
import type { AssertionRecorder } from '../test-backbone/assertion-recorder.ts';
import { retainLateAssertionFailures } from '../test-backbone/late-assertion-result.ts';
import { interruptedPropertyEvidence } from '../test-backbone/property-evidence.ts';
import { observeCaseResourceOwners } from './resource-owner-observation.ts';
import { caseWithAsyncLeakPolicy, type AsyncLeakCheckedCase } from './execution-async-leak-policy.ts';
import { executeCaseBody } from './execution-supervision.ts';
import type { ExecuteCaseInput } from './case-attempt-context.ts';
import type { PerTestResult, PropertyCaseEvidence } from './run-result.ts';

type TimedLeakCheckedCase = {
    readonly endedAtMicroseconds: number;
    readonly leakCheckedCase: AsyncLeakCheckedCase;
    readonly startedAtMicroseconds: number;
};

async function reportBenchmarkProgress(
    input: ExecuteCaseInput,
    benchmark: NonNullable<PerTestResult['benchmark']>
): Promise<void> {
    const errors = await input.context.dependencies.asyncLeakMonitor.runOutsideCase(
        async function deliverCheckpoint() {
            return input.context.reporterDelivery.reportEvent({
                kind: 'benchmark-progress',
                benchmark,
                attempt: input.attempt,
                case: input.testCase.id,
                definitionLocations: input.testCase.definitionLocations,
                suitePath: input.testCase.suitePath,
                workId: input.testCase.workId
            });
        }
    );
    for (const error of errors) {
        input.supervision.recordRunnerError(error);
    }
}

async function runObservedCase(
    input: ExecuteCaseInput,
    recorder: AssertionRecorder
): Promise<Awaited<ReturnType<typeof executeCaseBody>>> {
    const retained = createStoredValue<PropertyCaseEvidence | null>(null);
    const completed = await executeCaseBody({
        seed: input.options.seed,
        async onBenchmarkUpdate(benchmark) {
            await reportBenchmarkProgress(input, benchmark);
        },
        async onPropertyUpdate(property) {
            retained.write(property);
            const errors = await input.context.dependencies.asyncLeakMonitor.runOutsideCase(
                async function deliverPropertyEvidence() {
                    return input.context.reporterDelivery.reportEvent({
                        kind: 'property-progress',
                        property,
                        attempt: input.attempt,
                        case: input.testCase.id,
                        definitionLocations: input.testCase.definitionLocations,
                        suitePath: input.testCase.suitePath,
                        workId: input.testCase.workId
                    });
                }
            );
            for (const error of errors) {
                input.supervision.recordRunnerError(error);
            }
        },
        propertyRun: input.options.propertyRun,
        testCase: input.testCase,
        timeoutPolicy: input.options.timeoutPolicy,
        supervision: input.supervision,
        dependencies: input.context.dependencies,
        attempt: { index: input.attempt }
    }, recorder);
    const property = interruptedPropertyEvidence(completed.result.property ?? retained.read());
    if (property === null) {
        return completed;
    }
    return {
        ...completed,
        result: {
            ...completed.result,
            property,
            attempts: [
                { ...completed.result.attempts[0], property },
                ...completed.result.attempts.slice(1).map(function retainEvidence(attempt) {
                    return { ...attempt, property };
                })
            ]
        }
    };
}

async function executeTimedLeakCheckedCase(
    input: ExecuteCaseInput,
    recorder: AssertionRecorder
): Promise<TimedLeakCheckedCase> {
    const startedAtMicroseconds = Number(input.context.dependencies.wallClock.currentMonotonicMicroseconds);
    const observedCase = await observeCaseResourceOwners(
        input.context.dependencies.readActiveResourceTypes,
        async function observeOwners() {
            return await input.context.dependencies.asyncLeakMonitor.runCase(
                input.testCase,
                async function runCase() {
                    return await runObservedCase(input, recorder);
                }
            );
        }
    );
    const leakCheckedCase = await caseWithAsyncLeakPolicy({
        readResourceBaseline() {
            return observedCase.baseline;
        },
        ambiguousResources() {
            return observedCase.ambiguousResources;
        },
        dependencies: input.context.dependencies,
        executedCase: observedCase.result,
        includeActiveResourceLeaks: input.options.execution.mode === 'serial-in-process',
        testCase: input.testCase
    });

    return {
        endedAtMicroseconds: Number(input.context.dependencies.wallClock.currentMonotonicMicroseconds),
        leakCheckedCase,
        startedAtMicroseconds
    };
}

export type ObservedCaseBody = {
    readonly publish: () => void;
    readonly retainLateFailures: <Executed extends { readonly result: PerTestResult; }>(executed: Executed) => Executed;
    readonly run: () => Promise<TimedLeakCheckedCase>;
};

export function observeCaseBody(input: ExecuteCaseInput): ObservedCaseBody {
    const recorder = createCaseAssertionRecorder(input.testCase, { index: input.attempt });
    return {
        publish() {
            recorder.close('settled');
            recorder.publish();
        },
        retainLateFailures(executed) {
            return retainLateAssertionFailures(executed, recorder.lateFailures());
        },
        async run() {
            return await executeTimedLeakCheckedCase(input, recorder);
        }
    };
}
