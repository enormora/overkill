import { z } from 'zod/v4';
import { ordinarySupervisedParentMessageSchema } from '../run/supervised-parent-message-schema.ts';
import {
    frozenSupervisedCommandSchema,
    sessionSupervisedCommandSchema
} from '../run/frozen-supervised-command-schema.ts';
import type { ProcessUsageSnapshot } from '../engine/process-usage.ts';
import { childProcessEnvelope, type ChildProcessEnvelope, envelopeMessage } from '../run/child-process-protocol.ts';
import type { CollectedRunPlan } from '../run/run-types.ts';
import type { SupervisedChildProcess } from '../run/supervised-child-process.ts';
import {
    supervisedChildCorrelationId,
    type SupervisedAssignmentCommand,
    type SupervisedChildCommand,
    type SupervisedChildMessage
} from '../run/supervised-protocol.ts';
import type { RunnerError } from '../packages/engine/engine.entry-point.ts';

const supervisedParentMessageSchema = z.union([
    ordinarySupervisedParentMessageSchema,
    frozenSupervisedCommandSchema,
    sessionSupervisedCommandSchema
]);

type ChildProcessOutputDataListener = (chunk: Uint8Array) => void;

type FakeSupervisedChildProcessOutput = SupervisedChildProcess['stdout'] & {
    readonly emit: (text: string) => void;
};

type FakeSupervisedChildCollection = {
    readonly collectedPlan: CollectedRunPlan;
    readonly runnerErrors: readonly RunnerError[];
};

type FakeSupervisedChildCollectionInput = {
    readonly command: SupervisedChildCommand;
    readonly emitMessage: (message: SupervisedChildMessage) => void;
    readonly file: string;
};

export type FakeSupervisedChildRunContext = {
    readonly assignment: SupervisedAssignmentCommand;
    readonly command: SupervisedChildCommand;
    readonly emitExit: () => void;
    readonly emitMessage: (message: SupervisedChildMessage) => void;
    readonly emitSample: (sample: ProcessUsageSnapshot) => void;
    readonly isKilled: () => boolean;
    readonly stderr: FakeSupervisedChildProcessOutput;
    readonly stdout: FakeSupervisedChildProcessOutput;
    readonly testFile: string;
};

type FakeSupervisedChildProcessInput = {
    readonly collect: (input: FakeSupervisedChildCollectionInput) => FakeSupervisedChildCollection;
    readonly run: (context: FakeSupervisedChildRunContext) => void;
};

function createFakeChildProcessOutput(): FakeSupervisedChildProcessOutput {
    const listeners: ChildProcessOutputDataListener[] = [];

    return {
        emit(text) {
            const chunk = Buffer.from(text);

            for (const listener of listeners) {
                listener(chunk);
            }
        },
        on(_event, listener) {
            listeners.push(listener);
        }
    };
}

type FakeSupervisedChildProcessState = {
    readonly emitExit: () => void;
    readonly emitMessage: (message: SupervisedChildMessage) => void;
    readonly onExit: (listener: () => void) => void;
    readonly onMessage: (listener: (message: ChildProcessEnvelope<SupervisedChildMessage>) => void) => void;
    readonly stderr: FakeSupervisedChildProcessOutput;
    readonly stdout: FakeSupervisedChildProcessOutput;
};

export function supervisedChildEnvelope(message: SupervisedChildMessage): ChildProcessEnvelope<SupervisedChildMessage> {
    return childProcessEnvelope(supervisedChildCorrelationId, message);
}

function createFakeSupervisedChildProcessState(): FakeSupervisedChildProcessState {
    const exitListeners: (() => void)[] = [];
    const messageListeners: ((message: ChildProcessEnvelope<SupervisedChildMessage>) => void)[] = [];

    return {
        emitExit() {
            for (const listener of exitListeners) {
                listener();
            }
        },
        emitMessage(message) {
            for (const listener of messageListeners) {
                listener(supervisedChildEnvelope(message));
            }
        },
        onExit(listener) {
            exitListeners.push(listener);
        },
        onMessage(listener) {
            messageListeners.push(listener);
        },
        stderr: createFakeChildProcessOutput(),
        stdout: createFakeChildProcessOutput()
    };
}

function testFileFromCommand(message: SupervisedChildCommand): string {
    const [ testFile ] = message.paths;

    if (testFile === undefined) {
        throw new Error('Fake supervised child requires a test file.');
    }

    return testFile;
}

export function createFakeSupervisedChildProcess(input: FakeSupervisedChildProcessInput): SupervisedChildProcess {
    const state = createFakeSupervisedChildProcessState();
    let command: SupervisedChildCommand | null = null;
    let killed = false;
    let testFile: string | null = null;

    function emitCollectedPlan(receivedCommand: SupervisedChildCommand): void {
        if (testFile === null) {
            throw new Error('Fake supervised child did not receive a test file.');
        }

        state.emitMessage({
            ...input.collect({ command: receivedCommand, emitMessage: state.emitMessage, file: testFile }),
            kind: 'collected'
        });
    }

    function emitCollectionFailure(error: unknown): void {
        state.emitMessage({
            event: {
                error: {
                    attributedToAttempt: null,
                    attributedTo: null,
                    cause: error,
                    diagnostics: [],
                    message: error instanceof Error ? error.message : String(error),
                    subtype: 'loader'
                },
                kind: 'runner-error'
            },
            kind: 'event'
        });
        state.emitExit();
    }

    function receiveRunCommand(message: SupervisedChildCommand): void {
        command = message;
        testFile = testFileFromCommand(message);

        try {
            emitCollectedPlan(message);
        } catch (error: unknown) {
            emitCollectionFailure(error);

            return;
        }

        if (message.kind === 'collect') {
            state.emitExit();
        }
    }

    function executeAssignment(assignment: SupervisedAssignmentCommand): void {
        if (command === null || testFile === null) {
            throw new Error('Fake supervised child did not receive a test file.');
        }

        input.run({
            assignment,
            command,
            emitExit: state.emitExit,
            emitMessage: state.emitMessage,
            emitSample(sample) {
                state.emitMessage({ kind: 'sample', sample });
            },
            isKilled() {
                return killed;
            },
            stderr: state.stderr,
            stdout: state.stdout,
            testFile
        });
    }

    return {
        closeTransport() {
            return undefined;
        },
        exitCode: null,
        launchEnvironmentKeys: null,
        kill() {
            killed = true;
            state.emitExit();
        },
        on(...registration) {
            const [ event, listener ] = registration;

            if (event === 'message') {
                state.onMessage(listener);
            } else if (event === 'exit' || event === 'close') {
                state.onExit(listener);
            }
        },
        pid: 1,
        send(message) {
            const parentMessage = envelopeMessage(
                message,
                supervisedChildCorrelationId,
                supervisedParentMessageSchema
            );

            if (parentMessage?.kind === 'assign') {
                executeAssignment(parentMessage);

                return;
            }

            if (parentMessage?.kind === 'select-analysis') {
                throw new Error('Unexpected analysis selection in a fake supervised child.');
            }
            if (parentMessage !== null) {
                receiveRunCommand(parentMessage);
            }
        },
        signalCode: null,
        stderr: state.stderr,
        stdout: state.stdout
    };
}
