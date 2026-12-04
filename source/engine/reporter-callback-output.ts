import type { Reporter } from './reporter.ts';
import {
    runWithReporterOutputScope,
    runWithReporterOutputScopeNow,
    type ReporterConsoleMethod
} from './reporter-output-scope.ts';

export type ReporterTimeout = {
    readonly cancel: () => void;
    readonly promise: Promise<never>;
};

export type ReporterCallback = () => unknown;

function rawConsoleMethods(reporter: Reporter): readonly ReporterConsoleMethod[] {
    return reporter.sinks.flatMap(function toConsoleMethods(sink): readonly ReporterConsoleMethod[] {
        if (sink.kind === 'stdout-raw') {
            return [ 'debug', 'info', 'log' ];
        }
        if (sink.kind === 'stderr-raw') {
            return [ 'error', 'warn' ];
        }

        return [];
    });
}

function reporterConsoleViolationMessage(method: ReporterConsoleMethod): string {
    return `Reporter used undeclared console.${method} output.`;
}

function firstScopeViolation(violations: readonly string[]): string | null {
    return violations[0] ?? null;
}

type ScopedReporterOutput = {
    readonly result: unknown;
    readonly violations: readonly string[];
};

function checkedReporterOutput(scoped: ScopedReporterOutput): unknown {
    const violation = firstScopeViolation(scoped.violations);
    if (violation !== null) {
        throw new Error(violation);
    }
    return scoped.result;
}

export async function scopedReporterCallbackOutput(
    reporter: Reporter,
    reporterTimeout: ReporterTimeout | null,
    callback: ReporterCallback
): Promise<unknown> {
    const methods = rawConsoleMethods(reporter);
    const scoped = reporterTimeout === null
        ? runWithReporterOutputScopeNow(methods, reporterConsoleViolationMessage, callback)
        : await runWithReporterOutputScope(
            methods,
            reporterConsoleViolationMessage,
            async function runReporterCallback() {
                return await Promise.race([ callback(), reporterTimeout.promise ]);
            }
        );
    return checkedReporterOutput(scoped);
}

export function scopedSynchronousReporterCallbackOutput(reporter: Reporter, callback: ReporterCallback): unknown {
    return checkedReporterOutput(
        runWithReporterOutputScopeNow(rawConsoleMethods(reporter), reporterConsoleViolationMessage, callback)
    );
}

export async function scopedReporterDisposal(
    reporter: Reporter,
    reporterTimeout: ReporterTimeout,
    dispose: () => Promise<void> | void
): Promise<void> {
    const scoped = await runWithReporterOutputScope(
        rawConsoleMethods(reporter),
        reporterConsoleViolationMessage,
        async function disposeReporter() {
            await Promise.race([ dispose(), reporterTimeout.promise ]);
        }
    );
    const violation = firstScopeViolation(scoped.violations);

    if (violation !== null) {
        throw new Error(violation);
    }
}
