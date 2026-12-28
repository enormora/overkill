import { formatCaseId } from '../test-backbone/identity.ts';
import type { RunResult, RunnerError, PerTestResult } from '../engine/run-result.ts';
import {
    defineReporter,
    type DefinedReporter,
    type FinalResultReporter,
    type RealTimeReporter,
    type ReporterEvent
} from '../engine/reporter.ts';
import { formatFailureSummary } from './failure-summary.ts';

export type TapConsoleReporterDependencies = {
    readonly stdoutConsole: Pick<typeof console, 'log'>;
};

type TapPoint = {
    readonly id: PerTestResult['id'];
    readonly outcome: PerTestResult['outcome'];
    readonly verdict: PerTestResult['verdict'];
};

function statusForOutcome(outcome: TapPoint['outcome'], verdict: TapPoint['verdict']): 'not ok' | 'ok' {
    if (outcome === null) {
        return verdict === 'process-exhausted' || verdict === 'crashed' ? 'not ok' : 'ok';
    }

    if (outcome.kind === 'fail' || outcome.kind === 'inconclusive') {
        return 'not ok';
    }

    return 'ok';
}

function diagnosticReason(outcome: TapPoint['outcome']): string | null {
    if (outcome === null) {
        return null;
    }

    if (outcome.kind === 'fail') {
        return formatFailureSummary(outcome.failures[0]);
    }

    if (outcome.kind === 'inconclusive') {
        return outcome.reason;
    }

    return null;
}

function formatDiagnostics(outcome: TapPoint['outcome']): string {
    const reason = diagnosticReason(outcome);

    return reason === null ? '' : `\n  ---\n  reason: ${reason}\n  ...`;
}

function formatDirective(outcome: TapPoint['outcome']): string {
    if (outcome === null) {
        return '';
    }

    if (outcome.kind === 'skip') {
        return ` # SKIP ${outcome.reason}`;
    }

    return '';
}

function formatTapPoint(tapPoint: TapPoint, index: number): string {
    return [
        `${statusForOutcome(tapPoint.outcome, tapPoint.verdict)} ${index + 1} - ${formatCaseId(tapPoint.id)}`,
        formatDirective(tapPoint.outcome),
        formatDiagnostics(tapPoint.outcome)
    ]
        .join('');
}

function formatRunnerErrorAsBailOut(error: RunnerError): string {
    return `Bail out! ${error.message}`;
}

function formatResultAsTap(testRunResult: RunResult): string {
    const version = 'TAP version 14';
    const plan = `1..${testRunResult.summary.planned}`;
    const testPoints = testRunResult.perTest.map(function toTapPoint(testResult, index) {
        return formatTapPoint({
            id: testResult.id,
            outcome: testResult.outcome,
            verdict: testResult.verdict
        }, index);
    });
    const bailOut = testRunResult.runnerErrors.map(formatRunnerErrorAsBailOut);

    return `${version}\n${plan}\n${[ ...testPoints, ...bailOut ].join('\n')}\n`;
}

function formatEventAsTapPoint(
    event: Extract<ReporterEvent, { readonly kind: 'test-end'; }>,
    index: number
): string {
    return formatTapPoint({
        id: event.case,
        outcome: event.outcome,
        verdict: event.verdict
    }, index);
}

export function createTapConsoleReporter(
    dependencies: TapConsoleReporterDependencies
): DefinedReporter<FinalResultReporter> {
    const { stdoutConsole } = dependencies;

    return defineReporter(function createTapConsoleRuntimeReporter() {
        return {
            dispose: null,
            kind: 'final-result',
            name: 'tap',
            sinks: [ { kind: 'stdout-raw' } ],

            async onResult({ result: currentTestRunResult }) {
                stdoutConsole.log(formatResultAsTap(currentTestRunResult));
            }
        };
    });
}

export function createTapConsoleRealTimeReporter(
    dependencies: TapConsoleReporterDependencies
): DefinedReporter<RealTimeReporter> {
    const { stdoutConsole } = dependencies;

    return defineReporter(function createTapConsoleRealTimeRuntimeReporter() {
        let nextTestPointIndex = 0;

        return {
            dispose: null,
            kind: 'real-time',
            name: 'tap-real-time',
            sinks: [ { kind: 'stdout-raw' } ],

            async onEvent(event) {
                if (event.kind === 'run-start') {
                    stdoutConsole.log('TAP version 14');
                } else if (event.kind === 'test-end' && event.completion === 'final') {
                    stdoutConsole.log(formatEventAsTapPoint(event, nextTestPointIndex));
                    nextTestPointIndex += 1;
                } else if (event.kind === 'runner-error') {
                    stdoutConsole.log(formatRunnerErrorAsBailOut(event.error));
                } else if (event.kind === 'run-end') {
                    stdoutConsole.log(`1..${event.result.summary.planned}`);
                }
            },

            onFinish: null
        };
    });
}
