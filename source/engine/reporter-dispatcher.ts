import type { Clock } from '@enormora/clock';
import { withRunnerInfrastructure } from '../execution-ownership.ts';
import {
    createReporterDisposal as createReporterDisposalFromCallback,
    type ReporterDisposal as CoreReporterDisposal
} from './reporter-disposal.ts';
import {
    recordRunnerErrorDelivery,
    recordUndeliveredRunnerError,
    trackRunnerErrorDelivery
} from './reporter-error-delivery-tracking.ts';
import {
    normalizeReporterOutput,
    type ReporterCallbackFailure,
    type ReporterCallbackSuccess,
    writeReporterOutputs
} from './reporter-managed-output.ts';
import type {
    DefinedOutputRenderer,
    OutputLineWriter,
    OutputRenderer
} from './reporter-output.ts';
import {
    scopedReporterCallbackOutput,
    scopedReporterDisposal,
    scopedSynchronousReporterCallbackOutput,
    type ReporterCallback,
    type ReporterTimeout
} from './reporter-callback-output.ts';
import { isSynchronousEventReporter, type DefinedReporter, type Reporter, type ReporterEvent } from './reporter.ts';
import type { RunReport, RunResult, RunnerError } from './run-result.ts';
import {
    createDeliveryReportingContext,
    prepareReporterDelivery,
    type PreparedDelivery,
    type FinalDelivery
} from './reporter-delivery-preparation.ts';

type RealTimeReporterInDispatch = Extract<Reporter, { readonly kind: 'real-time'; }>;

export type ReporterDispatcher = {
    readonly createDelivery: (
        reporters: readonly DefinedReporter[],
        outputRenderer: DefinedOutputRenderer
    ) => Promise<ReporterDelivery>;
    readonly trackRunnerErrorDelivery: <Result>(
        work: () => Promise<Result>
    ) => Promise<{
        readonly deliveredRunnerErrors: readonly RunnerError[];
        readonly result: Result;
        readonly undeliveredRunnerErrors: readonly RunnerError[];
    }>;
};

export type ReporterDelivery = {
    readonly disposeReporters: () => Promise<readonly RunnerError[]>;
    readonly reportEvent: (event: ReporterEvent) => Promise<readonly RunnerError[]>;
    readonly reportResult: (result: RunResult) => Promise<readonly RunnerError[]>;
};

export type ReporterDispatcherDependencies = {
    readonly stderr: OutputLineWriter;
    readonly stdout: OutputLineWriter;
    readonly wallClock: Clock;
};

type ReporterDispatchContext = {
    readonly dependencies: ReporterDispatcherDependencies;
    readonly outputRenderer: OutputRenderer;
    readonly reporters: readonly Reporter[];
};

type ReporterCallbackResult = ReporterCallbackFailure | ReporterCallbackSuccess;

type RuntimeReporterCollector = {
    readonly addReporter: (reporter: Reporter) => void;
    readonly reporters: () => readonly Reporter[];
};

const callbackTimeoutMs = 100;

export type ReporterDisposal = CoreReporterDisposal;

export const createReporterDisposal: typeof createReporterDisposalFromCallback = createReporterDisposalFromCallback;

function hasTerminalSink(sink: Reporter['sinks'][number]): boolean {
    return sink.kind.startsWith('stdout') || sink.kind.startsWith('stderr');
}

function hasTerminalReporter(reporter: Reporter): boolean {
    return reporter.sinks.some(hasTerminalSink);
}

function recordDeliveredRunnerErrorEvent(
    event: ReporterEvent,
    successes: readonly ReporterCallbackSuccess[],
    outputFailures: readonly ReporterCallbackFailure[]
): void {
    if (event.kind !== 'runner-error') {
        return;
    }

    const failedOutputReporters = new Set(
        outputFailures.map(function toReporter(failure) {
            return failure.reporter;
        })
    );
    const delivered = successes.some(function deliveredToTerminalReporter(success) {
        return hasTerminalReporter(success.reporter) && !failedOutputReporters.has(success.reporter);
    });

    if (!delivered) {
        recordUndeliveredRunnerError(event.error);
        return;
    }

    for (const success of successes) {
        if (hasTerminalReporter(success.reporter) && !failedOutputReporters.has(success.reporter)) {
            recordRunnerErrorDelivery(event.error);
        }
    }
}

function formatReporterError(reporter: Reporter, cause: unknown): RunnerError {
    const reason = cause instanceof Error ? cause.message : String(cause);

    return {
        attributedToAttempt: null,
        attributedTo: null,
        attributedToWork: null,
        cause,
        diagnostics: [ { label: 'reporter', value: reporter.name } ],
        message: `${reporter.name}: ${reason}`,
        subtype: 'reporter'
    };
}

function timeoutError(reporter: Reporter): Error {
    return new Error(`${reporter.name} reporter callback timed out after ${callbackTimeoutMs} ms.`);
}

function createReporterTimeout(
    dependencies: ReporterDispatcherDependencies,
    reporter: Reporter
): ReporterTimeout {
    return withRunnerInfrastructure(function createReporterWatchdog() {
        const { promise, reject } = Promise.withResolvers<never>();
        const timeout = dependencies.wallClock.setTimeout(function rejectTimedOutCallback() {
            reject(timeoutError(reporter));
        }, callbackTimeoutMs);
        return {
            cancel() {
                dependencies.wallClock.clearTimeout(timeout);
            },
            promise
        };
    });
}

async function awaitReporterCallback(
    dependencies: ReporterDispatcherDependencies,
    reporter: Reporter,
    callback: ReporterCallback
): Promise<ReporterCallbackResult> {
    const reporterTimeout = isSynchronousEventReporter(reporter) ? null : createReporterTimeout(dependencies, reporter);
    try {
        const output = await scopedReporterCallbackOutput(reporter, reporterTimeout, callback);

        return { kind: 'success', output: normalizeReporterOutput(output), reporter };
    } catch (error: unknown) {
        return { error: formatReporterError(reporter, error), kind: 'failure', reporter };
    } finally {
        reporterTimeout?.cancel();
    }
}

async function awaitReporterDispose(
    dependencies: ReporterDispatcherDependencies,
    reporter: Reporter,
    dispose: () => Promise<void> | void
): Promise<ReporterCallbackFailure | null> {
    const reporterTimeout = createReporterTimeout(dependencies, reporter);
    try {
        await scopedReporterDisposal(reporter, reporterTimeout, dispose);

        return null;
    } catch (error: unknown) {
        return { error: formatReporterError(reporter, error), kind: 'failure', reporter };
    } finally {
        reporterTimeout.cancel();
    }
}

function reporterFailures(results: readonly ReporterCallbackResult[]): readonly ReporterCallbackFailure[] {
    return results.flatMap(function collectFailure(result) {
        return result.kind === 'failure' ? [ result ] : [];
    });
}

function reporterSuccesses(results: readonly ReporterCallbackResult[]): readonly ReporterCallbackSuccess[] {
    return results.flatMap(function collectSuccess(result) {
        return result.kind === 'success' ? [ result ] : [];
    });
}

async function reportEventToReporter(
    dependencies: ReporterDispatcherDependencies,
    reporter: RealTimeReporterInDispatch,
    event: ReporterEvent
): Promise<ReporterCallbackResult> {
    return await awaitReporterCallback(
        dependencies,
        reporter,
        function sendReporterEvent(): ReturnType<ReporterCallback> {
            return reporter.onEvent(event);
        }
    );
}

async function reportRunnerErrorToOtherReporters(
    context: ReporterDispatchContext,
    failedReporter: Reporter,
    error: RunnerError
): Promise<readonly RunnerError[]> {
    const event: ReporterEvent = { error, kind: 'runner-error' };
    const failures = await Promise.all(
        context.reporters.map(async function reportRunnerError(reporter): Promise<ReporterCallbackResult | null> {
            const isNotRealTimeReporterKind = reporter.kind !== 'real-time';
            if (isNotRealTimeReporterKind || reporter === failedReporter) {
                return null;
            }

            return reportEventToReporter(context.dependencies, reporter, event);
        })
    );

    const results = failures.flatMap(function collectResult(result) {
        return result === null ? [] : [ result ];
    });
    const successes = reporterSuccesses(results);
    const outputFailures = writeReporterOutputs(
        context.dependencies,
        successes,
        context.outputRenderer,
        formatReporterError
    );
    recordDeliveredRunnerErrorEvent(event, successes, outputFailures);

    return [
        ...reporterFailures(results).map(function toError(failure) {
            return failure.error;
        }),
        ...outputFailures.map(function toError(failure) {
            return failure.error;
        })
    ];
}

async function collectReporterErrorsWithNotifications(
    context: ReporterDispatchContext,
    reporterErrors: readonly ReporterCallbackFailure[]
): Promise<readonly RunnerError[]> {
    if (reporterErrors.length === 0) {
        return [];
    }
    const notificationErrors = await Promise.all(
        reporterErrors.map(async function reportError(failure) {
            return reportRunnerErrorToOtherReporters(context, failure.reporter, failure.error);
        })
    );

    return [
        ...reporterErrors.map(function toError(failure) {
            return failure.error;
        }),
        ...notificationErrors.flat()
    ];
}

function synchronousEventReporter(reporters: readonly Reporter[]): RealTimeReporterInDispatch | null {
    const [ reporter ] = reporters;
    return reporters.length === 1 && reporter?.kind === 'real-time' && isSynchronousEventReporter(reporter)
        ? reporter
        : null;
}

function reportSynchronousEvent(
    reporter: RealTimeReporterInDispatch,
    event: ReporterEvent
): ReporterCallbackResult {
    try {
        const output = scopedSynchronousReporterCallbackOutput(reporter, function sendReporterEvent(): unknown {
            return reporter.onEvent(event);
        });
        return { kind: 'success', output: normalizeReporterOutput(output), reporter };
    } catch (error: unknown) {
        return { kind: 'failure', reporter, error: formatReporterError(reporter, error) };
    }
}

async function ordinaryEventResults(
    context: ReporterDispatchContext,
    event: ReporterEvent
): Promise<readonly ReporterCallbackResult[]> {
    const results = await Promise.all(
        context.reporters.map(async function reportRealTimeEvent(reporter): Promise<ReporterCallbackResult | null> {
            if (reporter.kind !== 'real-time') {
                return null;
            }

            return reportEventToReporter(context.dependencies, reporter, event);
        })
    );

    return results.flatMap(function collectResult(result) {
        return result === null ? [] : [ result ];
    });
}

async function reportEvent(
    context: ReporterDispatchContext,
    direct: RealTimeReporterInDispatch | null,
    event: ReporterEvent
): Promise<readonly RunnerError[]> {
    const callbackResults = direct === null
        ? await ordinaryEventResults(context, event)
        : [ reportSynchronousEvent(direct, event) ];
    const successes = reporterSuccesses(callbackResults);
    const outputErrors = writeReporterOutputs(
        context.dependencies,
        successes,
        context.outputRenderer,
        formatReporterError
    );
    recordDeliveredRunnerErrorEvent(event, successes, outputErrors);
    const reporterErrors = [ ...reporterFailures(callbackResults), ...outputErrors ];

    if (event.kind === 'runner-error') {
        return reporterErrors.map(function toError(failure) {
            return failure.error;
        });
    }

    return collectReporterErrorsWithNotifications(context, reporterErrors);
}

async function reportResult(
    context: ReporterDispatchContext,
    report: RunReport
): Promise<readonly RunnerError[]> {
    const results = await Promise.all(context.reporters.map(async function reportFinalResult(
        reporter
    ): Promise<ReporterCallbackResult | null> {
        if (reporter.kind === 'final-result') {
            return await awaitReporterCallback(
                context.dependencies,
                reporter,
                function reportResultToFinalReporter(): ReturnType<ReporterCallback> {
                    return reporter.onResult(report);
                }
            );
        }

        if (reporter.onFinish === null) {
            return null;
        }

        const { onFinish } = reporter;
        return await awaitReporterCallback(
            context.dependencies,
            reporter,
            function reportResultToRealTimeReporter(): ReturnType<ReporterCallback> {
                return onFinish(report);
            }
        );
    }));

    const callbackResults = results.flatMap(function collectResult(callbackResult) {
        return callbackResult === null ? [] : [ callbackResult ];
    });
    const successes = reporterSuccesses(callbackResults);
    const outputErrors = writeReporterOutputs(
        context.dependencies,
        successes,
        context.outputRenderer,
        formatReporterError
    );
    const reporterErrors = [ ...reporterFailures(callbackResults), ...outputErrors ];

    return collectReporterErrorsWithNotifications(context, reporterErrors);
}

async function disposeReporters(
    dependencies: ReporterDispatcherDependencies,
    reporters: readonly Reporter[]
): Promise<readonly RunnerError[]> {
    const failures = await Promise.all(reporters.map(async function disposeReporter(
        reporter
    ): Promise<ReporterCallbackFailure | null> {
        if (reporter.dispose === null) {
            return null;
        }

        return await awaitReporterDispose(dependencies, reporter, reporter.dispose);
    }));

    return failures.flatMap(function collectFailure(failure) {
        return failure === null ? [] : [ failure.error ];
    });
}

function createReporterDispatchContext(
    dependencies: ReporterDispatcherDependencies,
    reporters: readonly Reporter[],
    outputRenderer: OutputRenderer
): ReporterDispatchContext {
    return {
        dependencies,
        outputRenderer,
        reporters
    };
}

function createRuntimeReporterCollector(): RuntimeReporterCollector {
    const reporters: Reporter[] = [];

    return {
        addReporter(reporter) {
            reporters.push(reporter);
        },
        reporters() {
            return reporters;
        }
    };
}

async function throwWithReporterCleanupErrors(
    error: unknown,
    dependencies: ReporterDispatcherDependencies,
    reporters: readonly Reporter[]
): Promise<never> {
    const disposeErrors = await disposeReporters(dependencies, reporters);

    if (disposeErrors.length > 0) {
        throw new AggregateError(
            [ error, ...disposeErrors ],
            'Reporter delivery creation failed and reporter cleanup failed.',
            { cause: error }
        );
    }

    throw error;
}

async function prepareDispatch(
    dependencies: ReporterDispatcherDependencies,
    collector: RuntimeReporterCollector,
    prepare: () => PreparedDelivery
): Promise<PreparedDelivery> {
    try {
        return prepare();
    } catch (error: unknown) {
        return await throwWithReporterCleanupErrors(error, dependencies, collector.reporters());
    }
}
async function createReporterDelivery(
    dependencies: ReporterDispatcherDependencies,
    reporterDefinitions: readonly DefinedReporter[],
    outputRendererDefinition: DefinedOutputRenderer,
    final: FinalDelivery | null
): Promise<ReporterDelivery> {
    const runReporting = createDeliveryReportingContext(final);
    const reporterCollector = createRuntimeReporterCollector();
    const prepared = await prepareDispatch(dependencies, reporterCollector, function prepare() {
        return prepareReporterDelivery(reporterCollector, {
            definitions: reporterDefinitions,
            renderer: outputRendererDefinition,
            final
        }, runReporting);
    });
    const context = createReporterDispatchContext(dependencies, prepared.reporters, prepared.outputRenderer);
    const direct = synchronousEventReporter(prepared.reporters);
    let reportersDisposed = false;

    return {
        async disposeReporters() {
            if (reportersDisposed) {
                return [];
            }

            reportersDisposed = true;

            return await disposeReporters(dependencies, reporterCollector.reporters());
        },
        async reportEvent(event) {
            if (event.kind === 'run-start') {
                runReporting.observeFacts(event.facts);
            }

            return await reportEvent(context, direct, event);
        },
        async reportResult(result) {
            return await reportResult(context, await runReporting.report(result));
        }
    };
}

export function createReporterDispatcher(dependencies: ReporterDispatcherDependencies): ReporterDispatcher & {
    readonly createFinalDelivery: (
        reporters: readonly DefinedReporter[],
        renderer: DefinedOutputRenderer,
        facts: FinalDelivery['facts'],
        fallback: DefinedReporter
    ) => Promise<ReporterDelivery>;
} {
    return {
        async createDelivery(reporters, outputRenderer) {
            return await createReporterDelivery(dependencies, reporters, outputRenderer, null);
        },
        async createFinalDelivery(reporters, renderer, facts, fallback) {
            return await createReporterDelivery(dependencies, reporters, renderer, { facts, fallback });
        },
        async trackRunnerErrorDelivery(work) {
            return await trackRunnerErrorDelivery(work);
        }
    };
}
