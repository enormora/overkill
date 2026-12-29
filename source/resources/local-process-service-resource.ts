import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { createFailureArtifactStream, type FailureArtifactStream } from '../attachments/failure-artifact-stream.ts';
import { currentResourceFailureContext } from '../attachments/resource-failure-context.ts';
import { createLocalProcessOutput, type LocalProcessOutputWriters } from './local-process-output.ts';
import type { ResourceDependencies, ResourceScope } from './resources.ts';
import type { LocalServiceConsumerHandle, LocalServiceCreationContext } from './local-service-resource.ts';
import {
    localProcessServiceFactory,
    type CreateLocalProcessServiceResource,
    type LocalProcessChild,
    type LocalProcessCommand,
    type LocalProcessDefinition,
    type LocalProcessOwner,
    type LocalProcessServiceResourceInput,
    type LocalProcessShutdown
} from './local-process-service-descriptor.ts';

function attachOutputDrains(child: ChildProcess, output: LocalProcessOutputWriters): void {
    if (child.stdout === null || child.stderr === null) {
        throw new TypeError('Local process service requires piped stdout and stderr.');
    }

    child.stdout.on('data', output.appendStdout);
    child.stderr.on('data', output.appendStderr);
    child.stdout.on('end', output.finishStdout);
    child.stderr.on('end', output.finishStderr);
}

function spawnLocalProcess(command: LocalProcessCommand, output: LocalProcessOutputWriters): ChildProcess {
    const child = spawn(command.command, command.arguments, {
        cwd: command.workingDirectory ?? process.cwd(),
        env: command.environment,
        stdio: [ 'ignore', 'pipe', 'pipe' ]
    });

    attachOutputDrains(child, output);

    return child;
}

export type LocalProcessRuntime = {
    readonly spawn: (command: LocalProcessCommand, output: LocalProcessOutputWriters) => LocalProcessChild;
    readonly delay: (milliseconds: number, signal: AbortSignal) => Promise<boolean>;
};

const nativeProcessRuntime: LocalProcessRuntime = {
    spawn: spawnLocalProcess,
    async delay(milliseconds, signal) {
        return await wait(milliseconds, false, { signal });
    }
};

function earlyProcessExit(owner: LocalProcessOwner, code: number | null, signal: string | null): Error {
    return new Error(
        [
            `Local process service exited before readiness: code ${String(code)}, signal ${String(signal)}.`,
            owner.output.stderr.text()
        ]
            .filter(Boolean)
            .join('\n')
    );
}

async function processExitFailure(owner: LocalProcessOwner): Promise<never> {
    return await new Promise(function rejectOnProcessExit(_resolve, reject) {
        owner.child.once('error', reject);
        owner.child.once('exit', function rejectEarlyExit(code, signal) {
            reject(earlyProcessExit(owner, code, signal));
        });
    });
}

async function readyLocalProcess<
    ConsumerHandle extends LocalServiceConsumerHandle,
    Dependencies extends ResourceDependencies
>(
    owner: LocalProcessOwner,
    context: LocalServiceCreationContext<Dependencies>,
    input: Pick<LocalProcessServiceResourceInput<string, ConsumerHandle, ResourceScope, Dependencies>, 'ready'>
): Promise<ConsumerHandle> {
    if (owner.child.exitCode !== null || owner.child.signalCode !== null) {
        throw earlyProcessExit(owner, owner.child.exitCode, owner.child.signalCode);
    }
    return await Promise.race([
        input.ready(owner, context),
        processExitFailure(owner)
    ]);
}

async function waitForProcessExit(child: LocalProcessChild): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) {
        return;
    }

    await new Promise<void>(function resolveOnExit(resolve) {
        child.once('exit', function resolveExit() {
            resolve();
        });
    });
}

async function processHasExited(child: LocalProcessChild): Promise<boolean> {
    await waitForProcessExit(child);
    return true;
}

async function processExitWithinGrace(
    child: LocalProcessChild,
    milliseconds: number,
    runtime: LocalProcessRuntime
): Promise<boolean> {
    const waiting = new AbortController();
    const exits = [ processHasExited(child), runtime.delay(milliseconds, waiting.signal) ];
    try {
        return await Promise.race(exits);
    } finally {
        waiting.abort();
    }
}

async function disposeLocalProcess(
    owner: LocalProcessOwner,
    shutdown: LocalProcessShutdown,
    runtime: LocalProcessRuntime
): Promise<void> {
    if (owner.child.exitCode !== null || owner.child.signalCode !== null) {
        return;
    }

    owner.child.kill(shutdown.gracefulSignal);
    const graceful = await processExitWithinGrace(owner.child, shutdown.graceMilliseconds, runtime);

    if (!graceful) {
        owner.child.kill(shutdown.forceSignal);
        await waitForProcessExit(owner.child);
    }
}

async function captureProcessOutput(
    closed: Promise<void>,
    stdout: FailureArtifactStream | null,
    stderr: FailureArtifactStream | null
): Promise<Error | null> {
    await closed;
    const closing = [ stdout, stderr ].flatMap(function closeCapture(capture) {
        return capture === null ? [] : [ capture.close() ];
    });
    try {
        await Promise.all(closing);
    } catch (error: unknown) {
        return error instanceof Error ? error : new Error('Service output capture failed.', { cause: error });
    }
    return null;
}

function processCaptures(): Readonly<Record<'stderr' | 'stdout', FailureArtifactStream | null>> {
    const context = currentResourceFailureContext();
    return {
        stdout: context === null
            ? null
            : createFailureArtifactStream(context, 'boundary-captured', 'stdout', 'text/plain'),
        stderr: context === null
            ? null
            : createFailureArtifactStream(context, 'boundary-captured', 'stderr', 'text/plain')
    };
}

export function createLocalProcessServiceDefinition<
    const Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Scope extends ResourceScope,
    const Dependencies extends ResourceDependencies
>(
    input: LocalProcessServiceResourceInput<Name, ConsumerHandle, Scope, Dependencies>,
    runtime: LocalProcessRuntime
): LocalProcessDefinition<Name, ConsumerHandle, Scope, Dependencies> {
    const captured = new WeakMap<LocalProcessOwner, Promise<Error | null>>();
    return {
        name: input.name,
        scope: input.scope,
        requirements: input.requirements,
        dependencies: input.dependencies,
        address: input.address,
        async start(creation: LocalServiceCreationContext<Dependencies>): Promise<LocalProcessOwner> {
            const command = await input.command(creation);
            const { stdout, stderr } = processCaptures();
            const output = createLocalProcessOutput(input.outputBufferBytes, { stdout, stderr });
            const child = runtime.spawn(command, output);
            const owner = Object.freeze({ child, output: output.output });
            const closed = new Promise<void>(function resolveClosedProcess(resolve) {
                child.once('close', function () {
                    resolve();
                });
            });
            const completion = captureProcessOutput(closed, stdout, stderr);
            captured.set(owner, completion);
            return owner;
        },
        async ready(owner: LocalProcessOwner, context: LocalServiceCreationContext<Dependencies>) {
            return await readyLocalProcess(owner, context, input);
        },
        async dispose(owner: LocalProcessOwner) {
            await disposeLocalProcess(owner, input.shutdown, runtime);
            const error = await captured.get(owner);
            if (error !== undefined && error !== null) {
                throw error;
            }
            captured.delete(owner);
        }
    };
}

export const createLocalProcessServiceResource: CreateLocalProcessServiceResource = localProcessServiceFactory(
    function defineNativeProcessService(input) {
        return createLocalProcessServiceDefinition(input, nativeProcessRuntime);
    }
);
