import {
    array,
    command,
    flag,
    multioption,
    oneOf,
    option,
    optional,
    positional,
    restPositionals,
    runSafely,
    string,
    subcommands
} from 'cmd-ts';
import { encodeReplayOptions } from '../../run/replay-options.ts';
import type { CommandLineRunner, CommandLineRunnerResult } from '../run/command-line.entry-point.ts';
import { createWitnessReplayCommand } from './witness-replay-command.ts';
import { configPathArgument, configPathType } from './command-line-config-path.ts';
import { createCorpusCommand } from './corpus-command.ts';
import { createBaselineCommand } from './baseline-command.ts';
import { runSeedType } from './run-reproducibility-parser.ts';
import {
    sharedCommandArguments,
    benchmarkCommandArguments,
    runExecutionArguments,
    listDisplayArguments,
    createRunTestsRequest,
    createListTestsRequest,
    fileSelectionType,
    titleSelectionType,
    type RunCommandArguments,
    type ListCommandArguments
} from './run-command-arguments.ts';

const repeatedText = array(string);
const historySections = array(
    oneOf([ 'summary', 'facts', 'diagnostics', 'diffs', 'output', 'artifacts' ] as const)
);
const historyCursor = optional(string);
const historyScope = option({
    long: 'scope',
    type: oneOf([ 'checkout', 'project' ] as const),
    defaultValue(): 'checkout' {
        return 'checkout';
    }
});

function parseHistoryInteger(value: string): number {
    return /^\d+$/u.test(value) ? Number(value) : Number.NaN;
}

export type CommandLineParserExit = {
    readonly exitCode: number;
    readonly into: 'stderr' | 'stdout';
    readonly message: string;
};

type DispatchedCommandResult = {
    readonly kind: 'command-result';
    readonly result: CommandLineRunnerResult;
};

type ParserExitResult = {
    readonly kind: 'parser-exit';
    readonly exit: CommandLineParserExit;
};

type CommandLineDispatchResult = DispatchedCommandResult | ParserExitResult;

type ParsedBenchmarkRun = {
    readonly command: 'calibrate' | 'list' | 'run';
    readonly value: Promise<CommandLineRunnerResult>;
};
type ParsedBenchmarkBaseline = {
    readonly command: 'baseline';
    readonly value: { readonly value: Promise<CommandLineRunnerResult>; };
};

async function benchmarkCommandResult(
    parsed: ParsedBenchmarkBaseline | ParsedBenchmarkRun
): Promise<CommandLineRunnerResult> {
    return parsed.command === 'baseline' ? await parsed.value.value : await parsed.value;
}

type ParsedBenchmark = { readonly command: 'bench'; readonly value: ParsedBenchmarkBaseline | ParsedBenchmarkRun; };
type ParsedOrdinary = {
    readonly command: 'list' | 'merge-results' | 'replay' | 'replay-witness' | 'run';
    readonly value: Promise<CommandLineRunnerResult>;
};
type ParsedCommandNamespace = {
    readonly command: 'baseline' | 'corpus' | 'history';
    readonly value: { readonly value: Promise<CommandLineRunnerResult>; };
};
type ParsedRoot = ParsedBenchmark | ParsedCommandNamespace | ParsedOrdinary;
function isCommandNamespace(parsed: ParsedRoot): parsed is ParsedCommandNamespace {
    return [ 'baseline', 'corpus', 'history' ].includes(parsed.command);
}
async function resolvedCommandResult(parsed: ParsedRoot): Promise<CommandLineRunnerResult> {
    if (parsed.command === 'bench') {
        return await benchmarkCommandResult(parsed.value);
    }
    if (isCommandNamespace(parsed)) {
        return await parsed.value.value;
    }
    return await parsed.value;
}
export async function dispatchOverkillCommand(
    commandArguments: readonly string[],
    loadRunner: () => Promise<CommandLineRunner>,
    cwd: string,
    writePreview: (lines: readonly string[]) => Promise<void>
): Promise<CommandLineDispatchResult> {
    const runCommand = command({
        name: 'run',
        args: {
            ...sharedCommandArguments,
            coverage: flag({ long: 'coverage' }),
            recordForMerge: flag({ long: 'record-for-merge' }),
            ...runExecutionArguments
        },
        async handler(args: RunCommandArguments<string>) {
            const request = createRunTestsRequest(args, cwd);
            const runner = await loadRunner();
            return await runner.runTests(request);
        }
    });
    const baselineCommands = Object.fromEntries(
        ([ 'apply', 'bootstrap', 'diff', 'update' ] as const).map(function baselineVerb(verb) {
            return [
                verb,
                command({
                    name: verb,
                    args: { ...benchmarkCommandArguments, ...runExecutionArguments },
                    async handler(args) {
                        const runner = await loadRunner();
                        const request = createRunTestsRequest(
                            { ...args, coverage: false, recordForMerge: false },
                            cwd
                        );
                        return await runner.bench.baseline[verb](request);
                    }
                })
            ];
        })
    );
    const benchmarkCommand = subcommands({
        name: 'bench',
        description: 'Benchmark commands.',
        cmds: {
            baseline: subcommands({
                name: 'baseline',
                description: 'Performance baseline commands.',
                cmds: {
                    ...baselineCommands,
                    list: command({
                        name: 'list',
                        args: {
                            configPath: benchmarkCommandArguments.configPath,
                            paths: benchmarkCommandArguments.paths,
                            profile: benchmarkCommandArguments.profile
                        },
                        async handler(args) {
                            const runner = await loadRunner();
                            return await runner.bench.baseline.list({
                                configPath: args.configPath,
                                cwd,
                                listRequest: { paths: args.paths, profile: args.profile }
                            });
                        }
                    })
                }
            }),
            list: command({
                name: 'list',
                args: { ...benchmarkCommandArguments, ...listDisplayArguments },
                async handler(args: ListCommandArguments<string | null>) {
                    const runner = await loadRunner();

                    return await runner.bench.listBenchmarks(createListTestsRequest(args, cwd));
                }
            }),
            calibrate: command({
                name: 'calibrate',
                description: 'Capture benchmark calibration references.',
                args: { ...benchmarkCommandArguments, ...runExecutionArguments },
                async handler(args) {
                    const runner = await loadRunner();
                    return await runner.bench.calibrate(
                        createRunTestsRequest({ ...args, coverage: false, recordForMerge: false }, cwd)
                    );
                }
            }),
            run: command({
                name: 'run',
                args: {
                    ...benchmarkCommandArguments,
                    ...runExecutionArguments,
                    cpuProfile: flag({ long: 'cpu-profile', description: 'Capture sampled CPU stacks.' }),
                    heapProfile: flag({ long: 'heap-profile', description: 'Capture sampled JavaScript allocations.' })
                },
                async handler(args) {
                    const request = createRunTestsRequest({ ...args, coverage: false, recordForMerge: false }, cwd);
                    const runner = await loadRunner();
                    if (args.cpuProfile) {
                        return await runner.bench.runBenchmarks({
                            ...request,
                            profiling: { kinds: args.heapProfile ? [ 'cpu', 'heap' ] : [ 'cpu' ] }
                        });
                    }
                    return await runner.bench.runBenchmarks(
                        args.heapProfile
                            ? { ...request, profiling: { kinds: [ 'heap' ] } }
                            : request
                    );
                }
            })
        }
    });

    const historyCommand = subcommands({
        name: 'history',
        cmds: {
            case: command({
                name: 'case',
                description: 'Inspect retained observations for matching cases.',
                args: {
                    configPath: configPathArgument,
                    file: option({ long: 'file', type: fileSelectionType }),
                    title: option({ long: 'title', type: titleSelectionType }),
                    scope: historyScope
                },
                async handler({ configPath, file, title, scope }) {
                    const runner = await loadRunner();
                    return await runner.history.case({ cwd, configPath, file, title, scope });
                }
            }),
            compare: command({
                name: 'compare',
                description: 'Compare retained run outcomes and recorded execution conditions.',
                args: {
                    configPath: configPathArgument,
                    beforeId: positional({ type: string, displayName: 'before-id' }),
                    afterId: positional({ type: string, displayName: 'after-id' })
                },
                async handler({ configPath, beforeId, afterId }) {
                    const runner = await loadRunner();
                    return await runner.history.compare({ cwd, configPath, beforeId, afterId });
                }
            }),
            show: command({
                name: 'show',
                args: {
                    configPath: configPathArgument,
                    runId: positional({ type: string, displayName: 'run-id' }),
                    work: multioption({
                        long: 'work',
                        type: repeatedText,
                        defaultValue() {
                            return [];
                        }
                    }),
                    attempts: multioption({
                        long: 'attempt',
                        type: repeatedText,
                        defaultValue() {
                            return [];
                        }
                    }),
                    failures: multioption({
                        long: 'failure',
                        type: repeatedText,
                        defaultValue() {
                            return [];
                        }
                    }),
                    sections: multioption({
                        long: 'section',
                        type: historySections,
                        defaultValue() {
                            return [];
                        }
                    }),
                    limit: option({
                        long: 'limit',
                        type: string,
                        defaultValue() {
                            return '100';
                        }
                    }),
                    maxBytes: option({
                        long: 'max-bytes',
                        type: string,
                        defaultValue() {
                            return '32768';
                        }
                    }),
                    cursor: option({ long: 'cursor', type: historyCursor })
                },
                async handler(args) {
                    const runner = await loadRunner();
                    return await runner.history.show({
                        cwd,
                        configPath: args.configPath,
                        runId: args.runId,
                        query: {
                            work: args.work,
                            attempts: args.attempts.map(parseHistoryInteger),
                            failures: args.failures,
                            sections: args.sections,
                            limit: parseHistoryInteger(args.limit),
                            maxBytes: parseHistoryInteger(args.maxBytes),
                            cursor: args.cursor ?? null
                        }
                    });
                }
            }),
            list: command({
                name: 'list',
                args: { configPath: configPathArgument, scope: historyScope },
                async handler(args) {
                    const runner = await loadRunner();
                    return await runner.history.list({
                        cwd,
                        configPath: args.configPath,
                        dryRun: false,
                        yes: false,
                        scope: args.scope
                    });
                }
            }),
            prune: command({
                name: 'prune',
                args: { configPath: configPathArgument, dryRun: flag({ long: 'dry-run' }) },
                async handler(args) {
                    const runner = await loadRunner();
                    return await runner.history.prune({
                        cwd,
                        configPath: args.configPath,
                        dryRun: args.dryRun,
                        yes: false
                    });
                }
            }),
            compact: command({
                name: 'compact',
                args: { configPath: configPathArgument },
                async handler(args) {
                    const runner = await loadRunner();
                    return await runner.history.compact({
                        cwd,
                        configPath: args.configPath,
                        dryRun: false,
                        yes: false
                    });
                }
            }),
            clear: command({
                name: 'clear',
                args: { configPath: configPathArgument, yes: flag({ long: 'yes' }) },
                async handler(args) {
                    const runner = await loadRunner();
                    return await runner.history.clear({
                        cwd,
                        configPath: args.configPath,
                        dryRun: false,
                        yes: args.yes
                    });
                }
            })
        }
    });
    const commandLine = subcommands({
        name: 'overkill',
        cmds: {
            replay: command({
                name: 'replay',
                args: {
                    configPath: configPathArgument,
                    arguments: restPositionals({ type: string }),
                    debug: runExecutionArguments.debug,
                    debugScope: runExecutionArguments.debugScope,
                    unboundedDiagnostics: runExecutionArguments.unboundedDiagnostics
                },
                async handler(args) {
                    const options = encodeReplayOptions(args);
                    const runner = await loadRunner();
                    return await runner.replayRun({
                        cwd,
                        configPath: args.configPath,
                        arguments: [ ...args.arguments, ...options ]
                    });
                }
            }),
            'replay-witness': createWitnessReplayCommand(loadRunner, cwd, {
                config: configPathType,
                seed: runSeedType
            }),
            corpus: createCorpusCommand(loadRunner, cwd, writePreview),
            'merge-results': command({
                name: 'merge-results',
                args: { configPath: configPathArgument, paths: restPositionals({ type: string }) },
                async handler(args) {
                    const runner = await loadRunner();
                    return await runner.mergeResults({ cwd, configPath: args.configPath, paths: args.paths });
                }
            }),
            history: historyCommand,
            baseline: createBaselineCommand(loadRunner, cwd),
            bench: benchmarkCommand,
            list: command({
                name: 'list',
                args: {
                    ...sharedCommandArguments,
                    ...listDisplayArguments
                },
                async handler(args: ListCommandArguments<string>) {
                    const runner = await loadRunner();

                    return await runner.listTests(createListTestsRequest(args, cwd));
                }
            }),
            run: runCommand
        }
    });
    const result = await runSafely(commandLine, Array.from(commandArguments));
    const { _tag: parserStatus } = result;
    if (parserStatus === 'error') {
        return { kind: 'parser-exit', exit: result.error.config };
    }
    return { kind: 'command-result', result: await resolvedCommandResult(result.value) };
}
