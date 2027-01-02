import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { ReporterDelivery } from './reporter-dispatcher.ts';
import type { ReporterEvent } from './reporter.ts';
import type { RunnerError } from './run-result.ts';

export type ReporterEventQueue = {
    readonly reportEvent: (event: ReporterEvent) => Promise<readonly RunnerError[]>;
};

type ReporterEventTarget = Pick<ReporterDelivery, 'reportEvent'>;

function commonSuitePrefixLength(
    firstSuitePath: TestPlanCase['suitePath'],
    secondSuitePath: TestPlanCase['suitePath']
): number {
    const shortestLength = Math.min(firstSuitePath.length, secondSuitePath.length);
    let prefixLength = 0;

    while (
        prefixLength < shortestLength &&
        firstSuitePath[prefixLength]?.title === secondSuitePath[prefixLength]?.title
    ) {
        prefixLength += 1;
    }

    return prefixLength;
}

async function waitForPreviousReport(previousReport: Promise<readonly RunnerError[]>): Promise<void> {
    try {
        await previousReport;
    } catch {
        return undefined;
    }

    return undefined;
}

export function createReporterEventQueue(
    reporterDelivery: ReporterEventTarget
): ReporterEventQueue {
    let previousReport = Promise.resolve<readonly RunnerError[]>([]);

    return {
        async reportEvent(event) {
            const report = (async function reportEventAfterPreviousReport() {
                await waitForPreviousReport(previousReport);

                return await reporterDelivery.reportEvent(event);
            })();
            previousReport = report;

            return await report;
        }
    };
}

export async function reportSuiteTransition(
    reporterDelivery: ReporterEventTarget,
    currentSuitePath: TestPlanCase['suitePath'],
    nextSuitePath: TestPlanCase['suitePath']
): Promise<readonly RunnerError[]> {
    let reporterErrors: readonly RunnerError[] = [];
    const sharedPrefixLength = commonSuitePrefixLength(currentSuitePath, nextSuitePath);

    for (let pathLength = currentSuitePath.length; pathLength > sharedPrefixLength; pathLength -= 1) {
        reporterErrors = [
            ...reporterErrors,
            ...await reporterDelivery.reportEvent({
                kind: 'suite-end',
                suitePath: currentSuitePath.slice(0, pathLength)
            })
        ];
    }

    for (let pathLength = sharedPrefixLength + 1; pathLength <= nextSuitePath.length; pathLength += 1) {
        reporterErrors = [
            ...reporterErrors,
            ...await reporterDelivery.reportEvent({
                kind: 'suite-start',
                suitePath: nextSuitePath.slice(0, pathLength)
            })
        ];
    }

    return reporterErrors;
}

export async function reportTestStart(
    testCase: TestPlanCase,
    attempt: number,
    reporter: ReporterEventTarget
): Promise<readonly RunnerError[]> {
    return await reporter.reportEvent({
        attempt,
        case: testCase.id,
        definitionLocations: testCase.definitionLocations,
        kind: 'test-start',
        suitePath: testCase.suitePath,
        workId: testCase.workId
    });
}
