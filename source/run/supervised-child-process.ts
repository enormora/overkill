import { dirname, join } from 'node:path';
import type { Clock } from '@enormora/clock';
import { currentReplay } from './replay-context.ts';
import { startChildShutdown } from './child-process-shutdown.ts';
import type { RuntimeCapabilityPolicyEnvironment } from './capability-policy-snapshots.ts';
import { childRoleArgument, supervisedChildRole } from './child-process-roles.ts';
import type { ResolvedRun, RunRequest, RunTestFamily } from './run-types.ts';
import { hardTimeoutError } from './supervised-run-process-policy.ts';
import {
    remainingHardTimeoutMilliseconds,
    type StoredRunValue,
    type SupervisedRunState
} from './supervised-run-state.ts';

import { analysisCompileEnvironment, analysisProcessGroupArgument } from './supervised-process-group.ts';

export type SupervisedChildCoverage = {
    readonly environment: {
        readonly NODE_DISABLE_COMPILE_CACHE: '1';
        readonly NODE_V8_COVERAGE: string;
    };
    readonly writablePath: string;
};

type SupervisedChildEventListener = {
    readonly error: (error: Error) => void;
    readonly close: () => void;
    readonly disconnect: () => void;
    readonly exit: () => void;
    readonly message: (message: unknown) => void;
};

type SupervisedChildListenerRegistration = {
    readonly [Event in keyof SupervisedChildEventListener]: readonly [
        Event,
        SupervisedChildEventListener[Event]
    ];
}[keyof SupervisedChildEventListener];

type SupervisedChildProcessOutput = {
    readonly on: (event: 'data', listener: (chunk: Uint8Array) => void) => unknown;
};

export type SupervisedChildProcess = {
    readonly closeTransport: () => void;
    readonly ownsProcessGroup?: true;
    readonly exitCode: number | null;
    readonly launchEnvironmentKeys: readonly string[] | null;
    readonly kill: (signal: 'SIGKILL') => unknown;
    readonly on: (...registration: SupervisedChildListenerRegistration) => unknown;
    readonly pid: number | undefined;
    readonly send: (message: Readonly<Record<string, unknown>>) => unknown;
    readonly signalCode: string | null;
    readonly stderr: SupervisedChildProcessOutput | null;
    readonly stdout: SupervisedChildProcessOutput | null;
};

export function kill(child: SupervisedChildProcess): void {
    startChildShutdown(child);
    if (
        child.ownsProcessGroup === true ||
        child.pid !== undefined && child.exitCode === null && child.signalCode === null
    ) {
        child.kill('SIGKILL');
    }
}

export type SupervisedChildHardTimeout = {
    readonly clear: () => void;
    readonly start: () => void;
};

type SupervisedHardTimeoutRuntime = {
    readonly analysis: boolean;
    readonly child: SupervisedChildProcess;
    readonly dependencies: { readonly wallClock: Clock; };
    readonly resolvedRun: ResolvedRun;
    readonly state: SupervisedRunState;
    readonly terminalFailure: StoredRunValue<boolean>;
};

export function replayUsesLocalProcessPolicy(run: ResolvedRun): boolean {
    return run.facts.execution.processModel === 'in-process' && currentReplay() !== null;
}
export function isSupervisedAnalysis(run: ResolvedRun): boolean {
    const profile = run.config.profiles[run.facts.execution.profile];
    return profile !== undefined && typeof profile.testFamily !== 'string' &&
        profile.testFamily.features.execution === 'analysis';
}

function preparationHardTimeout(run: ResolvedRun): number | null {
    return run.plan.kind !== 'local' && run.plan.collectedPlan.family !== null
        ? run.facts.execution.timeoutPolicy.hardMilliseconds
        : null;
}
export function createSupervisedHardTimeout(
    runtime: SupervisedHardTimeoutRuntime
): SupervisedChildHardTimeout {
    let hardTimeout: ReturnType<Clock['setTimeout']> | null = null;
    const { analysis } = runtime;

    function clear(): void {
        if (hardTimeout !== null) {
            runtime.dependencies.wallClock.clearTimeout(hardTimeout);
            hardTimeout = null;
        }
    }

    return {
        clear,
        start() {
            if (replayUsesLocalProcessPolicy(runtime.resolvedRun) || analysis && hardTimeout !== null) {
                return;
            }
            clear();
            const remainingMilliseconds = remainingHardTimeoutMilliseconds(
                runtime.state.activeCases.values(),
                Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds),
                runtime.resolvedRun.facts.execution.timeoutPolicy.hardMilliseconds
            ) ?? preparationHardTimeout(runtime.resolvedRun);

            if (remainingMilliseconds === null) {
                return;
            }

            hardTimeout = runtime.dependencies.wallClock.setTimeout(function killHardTimedOutChild() {
                runtime.terminalFailure.write(true);
                runtime.state.recordRunnerError(hardTimeoutError(
                    runtime.state,
                    runtime.resolvedRun.facts.execution.timeoutPolicy.hardMilliseconds
                ));
                runtime.state.recordTerminalActiveCases(
                    'crashed',
                    Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds)
                );
                kill(runtime.child);
            }, remainingMilliseconds);
        }
    };
}

type SupervisedChildStartOptions = {
    readonly analysis?: boolean | undefined;
    readonly capabilityRestrictions: {
        readonly mode: 'disabled' | 'enabled';
    };
    readonly cwd: string;
    readonly coverage: SupervisedChildCoverage | null;
    readonly environmentVariables: RuntimeCapabilityPolicyEnvironment;
    readonly testFamily: RunTestFamily;
};

type SupervisedChildForkOptions = {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly execArgv: readonly string[];
    readonly stdio: readonly ['ignore', 'pipe', 'pipe', 'ipc'];
    readonly detached?: boolean;
};

export type SupervisedChildProcessStarterDependencies = {
    readonly childPackageRoot: string;
    readonly childProcessEntryPoint: string;
    readonly fork: (
        modulePath: string,
        childArguments: readonly string[],
        options: SupervisedChildForkOptions
    ) => SupervisedChildProcess;
    readonly realpath: (path: string) => Promise<string>;
    readonly resolveTypeScriptBootstrapRead: (
        cwd: string,
        permissionRoots: readonly string[]
    ) => Promise<string | null>;
};

export type SupervisedChildProcessStarter = (
    options: SupervisedChildStartOptions
) => Promise<SupervisedChildProcess>;

type TraceEnvMutation = {
    readonly capability: string;
    readonly message: string;
};

export type SupervisedChildOutputRuntime = {
    readonly isCollecting: () => boolean;
    readonly capabilityRestrictions: {
        readonly mode: 'disabled' | 'enabled';
    };
    readonly capture: RunRequest['capture'];
    readonly child: SupervisedChildProcess;
    readonly dependencies: {
        readonly liveOutput: {
            readonly stderr: {
                readonly write: (chunk: Uint8Array) => void;
            };
            readonly stdout: {
                readonly write: (chunk: Uint8Array) => void;
            };
        };
        readonly wallClock: Pick<Clock, 'currentMonotonicMicroseconds'>;
    };
    readonly state: SupervisedRunState;
    readonly terminalFailure: StoredRunValue<boolean>;
};

function definedEnvironmentVariables(
    environmentVariables: RuntimeCapabilityPolicyEnvironment
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(environmentVariables).filter(function hasEnvironmentValue(
            entry
        ): entry is [string, string] {
            return entry[1] !== undefined;
        })
    );
}

function sanitizedMicrotestEnvironment(
    environmentVariables: RuntimeCapabilityPolicyEnvironment
): Record<string, string> {
    const environment = definedEnvironmentVariables(environmentVariables);

    delete environment.NODE_OPTIONS;
    delete environment.NODE_CONFIG;
    delete environment.NODE_CHANNEL_FD;
    delete environment.NODE_UNIQUE_ID;

    return environment;
}

export function sanitizedChildEnvironment(
    environmentVariables: RuntimeCapabilityPolicyEnvironment,
    testFamily: RunTestFamily
): Record<string, string> {
    if (testFamily !== 'microtest' && testFamily !== 'property') {
        return definedEnvironmentVariables(environmentVariables);
    }

    return sanitizedMicrotestEnvironment(environmentVariables);
}

function nodeModulesCandidates(startPath: string): readonly string[] {
    const candidates: string[] = [];
    let currentPath = startPath;
    let parentPath = dirname(currentPath);

    while (parentPath !== currentPath) {
        candidates.push(join(currentPath, 'node_modules'));
        currentPath = parentPath;
        parentPath = dirname(currentPath);
    }

    return [ ...candidates, join(currentPath, 'node_modules') ];
}

async function existingRealPath(
    path: string,
    dependencies: SupervisedChildProcessStarterDependencies
): Promise<string | null> {
    try {
        return await dependencies.realpath(path);
    } catch {
        return null;
    }
}

async function existingPermissionRoots(
    paths: readonly string[],
    dependencies: SupervisedChildProcessStarterDependencies
): Promise<readonly string[]> {
    const roots: string[] = [];

    for (const candidatePath of paths) {
        const realPath = await existingRealPath(candidatePath, dependencies);

        if (realPath !== null) {
            roots.push(candidatePath, realPath);
        }
    }

    return roots;
}

async function readPermissionRoots(
    options: SupervisedChildStartOptions,
    dependencies: SupervisedChildProcessStarterDependencies
): Promise<readonly string[]> {
    return Array
        .from(
            new Set(
                await existingPermissionRoots([
                    options.cwd,
                    dependencies.childPackageRoot,
                    ...nodeModulesCandidates(options.cwd),
                    ...nodeModulesCandidates(dependencies.childPackageRoot)
                ], dependencies)
            )
        )
        .toSorted(function parentRootsFirst(left, right) {
            return left.length - right.length;
        });
}

async function supervisedChildExecArgv(
    options: SupervisedChildStartOptions,
    dependencies: SupervisedChildProcessStarterDependencies
): Promise<string[]> {
    if (options.capabilityRestrictions.mode === 'disabled') {
        return options.testFamily === 'benchmark' ? [ '--expose-gc' ] : [];
    }

    const permissionRoots = await readPermissionRoots(options, dependencies);
    const typeScriptProbe = await dependencies.resolveTypeScriptBootstrapRead(options.cwd, permissionRoots);
    const readPaths = typeScriptProbe === null ? permissionRoots : [ ...permissionRoots, typeScriptProbe ];

    return [
        '--permission',
        '--trace-env',
        '--trace-env-js-stack',
        ...options.coverage === null
            ? []
            : [
                '--allow-inspector',
                '--disable-warning=PERM0004',
                `--allow-fs-write=${options.coverage.writablePath}`
            ],
        ...readPaths.map(function allowRead(root) {
            return `--allow-fs-read=${root}`;
        })
    ];
}

function assertAnalysisProcessGroup(analysis: boolean): void {
    if (analysis && ![ 'darwin', 'linux' ].includes(process.platform)) {
        throw new Error('Supervised analysis requires process-group ownership on Linux or macOS.');
    }
}

export function createSupervisedChildProcessStarter(
    dependencies: SupervisedChildProcessStarterDependencies
): SupervisedChildProcessStarter {
    return async function startSupervisedChild(options) {
        const analysis = options.analysis === true;
        assertAnalysisProcessGroup(analysis);
        const environment = sanitizedChildEnvironment(options.environmentVariables, options.testFamily);

        return dependencies.fork(
            dependencies.childProcessEntryPoint,
            [
                childRoleArgument(supervisedChildRole),
                ...analysis ? [ analysisProcessGroupArgument ] : []
            ],
            {
                ...analysis ? { detached: true } : {},
                cwd: options.cwd,
                env: options.coverage === null
                    ? await analysisCompileEnvironment(analysis, environment)
                    : { ...environment, ...options.coverage.environment },
                execArgv: await supervisedChildExecArgv(options, dependencies),
                stdio: [ 'ignore', 'pipe', 'pipe', 'ipc' ]
            }
        );
    };
}

export async function runSupervisedChildProcessEntryPoint(
    childArguments: readonly string[],
    loadSupervisedChild: () => Promise<unknown>
): Promise<void> {
    if (childArguments.includes(childRoleArgument(supervisedChildRole))) {
        await loadSupervisedChild();
    }
}

function recordOrWriteCapturedOutput(
    stream: 'stderr' | 'stdout',
    chunk: Uint8Array,
    runtime: SupervisedChildOutputRuntime
): void {
    if (runtime.state.captureMode(runtime.capture) === 'live') {
        runtime.dependencies.liveOutput[stream].write(chunk);

        return;
    }

    runtime.state.recordCapturedOutput(
        stream,
        chunk,
        Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds)
    );
}

function observeChildStdout(runtime: SupervisedChildOutputRuntime): void {
    runtime.child.stdout?.on('data', function recordStdoutOutput(chunk: Uint8Array) {
        if (chunk.length === 0) {
            return;
        }

        if (runtime.capabilityRestrictions.mode === 'disabled') {
            recordOrWriteCapturedOutput('stdout', chunk, runtime);

            return;
        }

        runtime.terminalFailure.write(true);
        runtime.state.recordRuntimePolicyViolation(
            'raw-stdout',
            'Runtime policy violation: supervised child wrote to stdout.'
        );
    });
}

const ignoredTraceEnvMutationVariables = new Set([
    'NODE_CHANNEL_FD',
    'NODE_CHANNEL_SERIALIZATION_MODE',
    'NODE_V8_COVERAGE',
    'NODE_UNIQUE_ID'
]);

function readTraceEnvMutationVariable(line: string): string | null {
    const match = /^\[--trace-env\] (?:delete|set) "(?<variable>[^"]+)"/u.exec(line);

    return match?.groups?.variable ?? null;
}

function normalizeEnvironmentKey(key: string): string {
    return process.platform === 'win32' ? key.toUpperCase() : key;
}

function createEnvironmentMutationFilter(runtime: SupervisedChildOutputRuntime) {
    const launchKeys = runtime.capabilityRestrictions.mode === 'enabled' ? runtime.child.launchEnvironmentKeys : null;
    const possiblyPresent = launchKeys === null ? null : new Set(launchKeys.map(normalizeEnvironmentKey));
    return function shouldReport(variable: string, isAssignment: boolean): boolean {
        const key = normalizeEnvironmentKey(variable);
        if (isAssignment) {
            possiblyPresent?.add(key);
            return true;
        }

        // A key absent at launch and never written in this child has no value to delete.
        return possiblyPresent?.has(key) !== false || !runtime.isCollecting();
    };
}

function readTraceEnvMutation(
    line: string,
    shouldReport: ReturnType<typeof createEnvironmentMutationFilter>
): TraceEnvMutation | null {
    const variable = readTraceEnvMutationVariable(line);

    if (variable === null || ignoredTraceEnvMutationVariables.has(variable)) {
        return null;
    }

    const isAssignment = line.startsWith('[--trace-env] set ');
    if (!shouldReport(variable, isAssignment)) {
        return null;
    }
    const action = isAssignment ? 'set' : 'deleted';
    return {
        capability: 'process-env',
        message: `Runtime policy violation: process.env value was ${action}: ${variable}.`
    };
}

function traceEnvStackLine(line: string): boolean {
    return line.trim() === '' || line === '----- JavaScript stack trace -----' || /^\d+:/u.test(line);
}

function recordTraceEnvMutation(
    mutation: TraceEnvMutation,
    runtime: SupervisedChildOutputRuntime
): void {
    runtime.terminalFailure.write(true);
    runtime.state.recordRuntimePolicyViolation(mutation.capability, mutation.message);
}

function recordRawStderr(runtime: SupervisedChildOutputRuntime): void {
    runtime.terminalFailure.write(true);
    runtime.state.recordRuntimePolicyViolation(
        'raw-stderr',
        'Runtime policy violation: supervised child wrote to stderr.'
    );
}

function ignoredStderrLine(line: string, readingTraceEnvStack: boolean): boolean {
    return line.startsWith('[--trace-env]') || readingTraceEnvStack && traceEnvStackLine(line);
}

function recordStderrLine(
    line: string,
    readingTraceEnvStack: boolean,
    runtime: SupervisedChildOutputRuntime,
    shouldReport: ReturnType<typeof createEnvironmentMutationFilter>
): boolean {
    const mutation = readTraceEnvMutation(line, shouldReport);

    if (mutation !== null) {
        recordTraceEnvMutation(mutation, runtime);

        return true;
    }

    if (ignoredStderrLine(line, readingTraceEnvStack)) {
        return true;
    }

    if (line.trim() !== '') {
        recordRawStderr(runtime);
    }

    return readingTraceEnvStack;
}

function observeChildStderr(runtime: SupervisedChildOutputRuntime): void {
    let pending = '';
    let readingTraceEnvStack = false;
    const shouldReport = createEnvironmentMutationFilter(runtime);

    runtime.child.stderr?.on('data', function recordStderrOutput(chunk: Uint8Array) {
        if (chunk.length === 0) {
            return;
        }

        if (runtime.capabilityRestrictions.mode === 'disabled') {
            recordOrWriteCapturedOutput('stderr', chunk, runtime);

            return;
        }

        pending += Buffer.from(chunk).toString('utf8');
        const lines = pending.split('\n');
        pending = lines.splice(-1).join('');

        for (const line of lines) {
            readingTraceEnvStack = recordStderrLine(line, readingTraceEnvStack, runtime, shouldReport);
        }
    });
}

export function observeSupervisedChildOutput(runtime: SupervisedChildOutputRuntime): void {
    observeChildStdout(runtime);
    observeChildStderr(runtime);
}
