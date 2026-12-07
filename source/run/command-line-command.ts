import { types } from 'node:util';
import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import { readDiagnosticError } from '../compare/serialized-value.ts';
import type { Except } from 'type-fest';
import type { BenchmarkProfilingRequest } from '../engine/benchmark-profiling.ts';
import type { RunResult, RunnerError } from '../engine/run-result.ts';
import { ReporterSinkConflictError } from '../engine/reporter.ts';
import { ConfigError } from '../config/config-error.ts';
import type { ConfigLoadRequest } from '../config/config-loader.ts';
import type { HistoryInspectionQuery } from './run-inspection-types.ts';
import type { ProfileRunRequest, RunRequest } from './run-types.ts';
import { RunCollectionError, RunResolutionError } from './run-errors.ts';

type CommandLineRunOrder = Exclude<RunRequest['order'], 'plan'>;

export const commandLineExitCodes = Object.freeze({
    argumentOrConfig: 3,
    internalCrash: 70,
    noTestsCollected: 4,
    pass: 0,
    processExhaustion: 5,
    runnerError: 2,
    testFailure: 1
});

export type CommandLineExitCode = typeof commandLineExitCodes[keyof typeof commandLineExitCodes];

type ExitCodeRule = {
    readonly exitCode: CommandLineExitCode;
    readonly matches: (result: RunResult) => boolean;
};

export type CommandLineRunTestsRequest = ConfigLoadRequest & {
    readonly runRequest: RunRequest;
};

type CommandLineListRequest<Profile extends string | null> = {
    readonly order: CommandLineRunOrder;
    readonly paths: readonly string[];
    readonly profile: Profile;
    readonly seed: RunRequest['seed'];
    readonly selection: RunRequest['selection'];
    readonly shard: RunRequest['shard'];
    readonly lastFailed: boolean;
    readonly withLocations: boolean;
    readonly withOrphans: boolean;
};

export type CommandLineListTestsRequest = ConfigLoadRequest & {
    readonly listRequest: CommandLineListRequest<string>;
};

export type CommandLineCommandContext = ConfigLoadRequest & {
    readonly arguments: readonly string[];
};

export type CommandLineRunnerResult = {
    readonly exitCode: CommandLineExitCode;
    readonly fallbackDiagnostics: readonly string[];
    readonly runResult: RunResult | null;
    readonly stdoutLines: readonly string[];
};

export type CommandLineCommand = (context: CommandLineCommandContext) => Promise<CommandLineRunnerResult>;

export type CommandLineBaselineRequest = ConfigLoadRequest & {
    readonly runRequest: Except<RunRequest, 'baselineUpdateMode'>;
};
export type CommandLineBaselineListRequest = ConfigLoadRequest & {
    readonly listRequest: { readonly paths: readonly string[]; readonly profile: string; };
};
export type CommandLineBaselineCommands = {
    readonly apply: (request: CommandLineBaselineRequest) => Promise<CommandLineRunnerResult>;
    readonly bootstrap: (request: CommandLineBaselineRequest) => Promise<CommandLineRunnerResult>;
    readonly diff: (request: CommandLineBaselineRequest) => Promise<CommandLineRunnerResult>;
    readonly list: (request: CommandLineBaselineListRequest) => Promise<CommandLineRunnerResult>;
    readonly update: (request: CommandLineBaselineRequest) => Promise<CommandLineRunnerResult>;
};

export type BenchmarkRunRequest = ProfileRunRequest<string | null>;

export type CommandLineBenchmarkRunRequest = ConfigLoadRequest & {
    readonly runRequest: BenchmarkRunRequest;
};

export type CommandLineBenchmarkListRequest = ConfigLoadRequest & {
    readonly listRequest: CommandLineListRequest<string | null>;
};

export type ProfiledCommandLineBenchmarkRunRequest = CommandLineBenchmarkRunRequest & {
    readonly profiling: BenchmarkProfilingRequest;
};

export type CommandLineBenchmarkCommands = {
    readonly calibrate: (request: CommandLineBenchmarkRunRequest) => Promise<CommandLineRunnerResult>;
    readonly baseline: CommandLineBenchmarkBaselineCommands;
    readonly listBenchmarks: (request: CommandLineBenchmarkListRequest) => Promise<CommandLineRunnerResult>;
    readonly runBenchmarks: (
        request: CommandLineBenchmarkRunRequest | ProfiledCommandLineBenchmarkRunRequest
    ) => Promise<CommandLineRunnerResult>;
};

export type CommandLineBenchmarkBaselineRequest = ConfigLoadRequest & {
    readonly runRequest: Except<BenchmarkRunRequest, 'baselineUpdateMode'>;
};

export type CommandLineBenchmarkBaselineListRequest = ConfigLoadRequest & {
    readonly listRequest: { readonly paths: readonly string[]; readonly profile: string | null; };
};

export type CommandLineBenchmarkBaselineCommands = {
    readonly apply: (request: CommandLineBenchmarkBaselineRequest) => Promise<CommandLineRunnerResult>;
    readonly bootstrap: (request: CommandLineBenchmarkBaselineRequest) => Promise<CommandLineRunnerResult>;
    readonly diff: (request: CommandLineBenchmarkBaselineRequest) => Promise<CommandLineRunnerResult>;
    readonly list: (request: CommandLineBenchmarkBaselineListRequest) => Promise<CommandLineRunnerResult>;
    readonly update: (request: CommandLineBenchmarkBaselineRequest) => Promise<CommandLineRunnerResult>;
};

function formatRunnerError(error: RunnerError): string {
    return `Overkill runner error: ${error.message}`;
}

export function formatRunnerErrorDiagnostics(errors: readonly RunnerError[]): readonly string[] {
    return errors.map(formatRunnerError);
}

function formatError(error: unknown): string {
    const details = readDiagnosticError(error);
    return boundDiagnosticText(details?.message ?? (typeof error === 'string' ? error : 'Non-error diagnostic'));
}

function isInspectableObject(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !types.isProxy(value);
}

function isRunnerError(value: unknown): value is RunnerError {
    return isInspectableObject(value) &&
        typeof Object.getOwnPropertyDescriptor(value, 'message')?.value === 'string' &&
        typeof Object.getOwnPropertyDescriptor(value, 'subtype')?.value === 'string';
}

function isAggregateFailure(error: unknown): error is AggregateError {
    return !types.isProxy(error) && error instanceof AggregateError;
}

function aggregateEntries(error: AggregateError): readonly unknown[] {
    const errors: unknown = Object.getOwnPropertyDescriptor(error, 'errors')?.value;
    return Array.isArray(errors) && !types.isProxy(errors) ? errors : [];
}

function primaryError(error: unknown): unknown {
    if (!isAggregateFailure(error)) {
        return error;
    }

    const cause: unknown = Object.getOwnPropertyDescriptor(error, 'cause')?.value;
    const first: unknown = Object.getOwnPropertyDescriptor(aggregateEntries(error), 0)?.value;
    return cause ?? first ?? error;
}

function formatSupplementalError(error: unknown): string {
    if (isRunnerError(error)) {
        return formatRunnerError(error);
    }

    return `Overkill internal error: ${formatError(error)}`;
}

function formatErrorDiagnostics(label: string, error: unknown): readonly string[] {
    const primary = primaryError(error);
    const diagnostics = [ `Overkill ${label}: ${formatError(primary)}` ];

    if (!isAggregateFailure(error)) {
        return diagnostics;
    }

    let skippedPrimary = false;
    const entries = aggregateEntries(error);
    const limit = 100;
    for (let index = 0; index < Math.min(entries.length, limit); index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(entries, index);
        if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
            continue;
        }
        const entry: unknown = descriptor.value;
        if (!skippedPrimary && entry === primary) {
            skippedPrimary = true;
        } else {
            diagnostics.push(formatSupplementalError(entry));
        }
    }
    if (entries.length > limit) {
        diagnostics.push(`[serialization omitted: aggregate entries ${limit}]`);
    }
    return diagnostics;
}

function hasProcessExhaustion(result: RunResult): boolean {
    return result.runnerErrors.some(function isProcessExhaustion(error) {
        return error.subtype === 'process-exhaustion';
    });
}

const exitCodeRules: readonly ExitCodeRule[] = [
    {
        exitCode: commandLineExitCodes.processExhaustion,
        matches(result) {
            return hasProcessExhaustion(result) || result.summary.processExhausted > 0;
        }
    },
    {
        exitCode: commandLineExitCodes.runnerError,
        matches(result) {
            return result.runnerErrors.length > 0;
        }
    },
    {
        exitCode: commandLineExitCodes.noTestsCollected,
        matches(result) {
            return result.planStatus === 'empty-selection';
        }
    },
    {
        exitCode: commandLineExitCodes.testFailure,
        matches(result) {
            return result.summary.failed > 0 || result.resourceChecks.some(function failedResource(snapshot) {
                return snapshot.failures.length > 0;
            });
        }
    },
    {
        exitCode: commandLineExitCodes.runnerError,
        matches(result) {
            return result.status === 'failed';
        }
    }
];

export function readExitCodeFromRunResult(result: RunResult): CommandLineExitCode {
    return exitCodeRules
        .find(function findMatchingRule(rule) {
            return rule.matches(result);
        })
        ?.exitCode ?? commandLineExitCodes.pass;
}

function createCommandLineErrorResult(
    exitCode: CommandLineExitCode,
    label: string,
    error: unknown
): CommandLineRunnerResult {
    return {
        exitCode,
        fallbackDiagnostics: formatErrorDiagnostics(label, error),
        runResult: null,
        stdoutLines: []
    };
}

function createCommandLineResolutionErrorResult(
    classifiedError: RunResolutionError,
    error: unknown
): CommandLineRunnerResult {
    if (classifiedError.code() === 'no-tests-collected') {
        return createCommandLineErrorResult(commandLineExitCodes.noTestsCollected, 'no tests collected', error);
    }

    return createCommandLineErrorResult(commandLineExitCodes.argumentOrConfig, 'argument error', error);
}

function createCommandLineCollectionErrorResult(error: RunCollectionError): CommandLineRunnerResult {
    return {
        exitCode: commandLineExitCodes.runnerError,
        fallbackDiagnostics: formatRunnerErrorDiagnostics([ error.runnerError() ]),
        runResult: null,
        stdoutLines: []
    };
}

export function createCommandLineErrorResultFromUnknown(error: unknown): CommandLineRunnerResult {
    const classifiedError = primaryError(error);

    if (classifiedError instanceof ConfigError || classifiedError instanceof ReporterSinkConflictError) {
        return createCommandLineErrorResult(commandLineExitCodes.argumentOrConfig, 'configuration error', error);
    }

    if (classifiedError instanceof RunResolutionError) {
        return createCommandLineResolutionErrorResult(classifiedError, error);
    }

    if (classifiedError instanceof RunCollectionError) {
        return createCommandLineCollectionErrorResult(classifiedError);
    }

    return createCommandLineErrorResult(commandLineExitCodes.internalCrash, 'internal error', error);
}

export type HistoryCommandRequest = ConfigLoadRequest & { readonly dryRun: boolean; readonly yes: boolean; };
export type HistoryCompareRequest = ConfigLoadRequest & { readonly beforeId: string; readonly afterId: string; };
type HistoryShowTarget = ConfigLoadRequest & { readonly runId: string; };
type HistoryShowQuery = HistoryShowTarget & { readonly query: HistoryInspectionQuery; };
export type HistoryShowRequest = HistoryShowQuery | HistoryShowTarget;
export type HistoryCaseRequest = ConfigLoadRequest & { readonly file: string; readonly title: string; };
type HistoryManagementCommand = (request: HistoryCommandRequest) => Promise<CommandLineRunnerResult>;

export type HistoryCommands = {
    readonly case: (request: HistoryCaseRequest) => Promise<CommandLineRunnerResult>;
    readonly compare: (request: HistoryCompareRequest) => Promise<CommandLineRunnerResult>;
    readonly show: (request: HistoryShowRequest) => Promise<CommandLineRunnerResult>;
    readonly list: HistoryManagementCommand;
    readonly prune: HistoryManagementCommand;
    readonly compact: HistoryManagementCommand;
    readonly clear: HistoryManagementCommand;
};
