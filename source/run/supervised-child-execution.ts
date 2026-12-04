import type { Clock } from '@enormora/clock';
import { preloadRuntimeExecution, type RuntimeExecute } from '../engine/execution.ts';
import { createReporterDispatcher } from '../engine/reporter-dispatcher.ts';
import { defineSynchronousEventReporter, type DefinedReporter } from '../engine/reporter.ts';
import { withAnalysisCollection } from './analysis-deadline.ts';
import { createHostExecutionDriver, type HostExecutionInput } from './host-family-execution.ts';
import { prepareSnapshotExecution, snapshotRuntimePolicy } from './snapshot-runtime.ts';
import { withReplayWire } from './replay-wire.ts';
import {
    assignedAnalysisCollection,
    type SupervisedAssignmentCommand,
    type SupervisedChildMessage,
    type SupervisedRunCommand
} from './supervised-protocol.ts';
import { createResourceLifecycleTiming, type ResourceLifecycleTiming } from './resource-lifecycle-timing.ts';

export function createSupervisedResourceLifecycleTiming(
    clock: Clock,
    send: (message: SupervisedChildMessage) => void
): ResourceLifecycleTiming {
    return createResourceLifecycleTiming({
        clock,
        processId: String(process.pid),
        target: {
            emit(span) {
                send({ kind: 'timing', span });
            },
            kind: 'local'
        },
        workerId: null
    });
}

type SupervisedChildReporterHost = {
    readonly send: (message: SupervisedChildMessage) => void;
};

function ignoreLine(): void {
    return undefined;
}

type SupervisedRunSettings = Pick<SupervisedRunCommand, 'capabilityRestrictions' | 'replay' | 'snapshots'>;
type SupervisedExecutionCommand = {
    readonly command: HostExecutionInput['command'] & SupervisedRunSettings;
    readonly assignment: SupervisedAssignmentCommand;
};

export async function createSupervisedChildExecute(
    wallClock: Clock,
    input: SupervisedExecutionCommand,
    sourcePlan: HostExecutionInput['sourcePlan'],
    readActiveResourceTypes: HostExecutionInput['readActiveResourceTypes']
): Promise<RuntimeExecute> {
    const { command, assignment } = input;
    if (command.capabilityRestrictions.mode === 'enabled') {
        await preloadRuntimeExecution();
    }
    const execute = await createHostExecutionDriver({
        command,
        processModel: 'supervised-process',
        readActiveResourceTypes,
        sourcePlan,
        reporterDispatcher: createReporterDispatcher({
            stderr: { writeLine: ignoreLine },
            stdout: { writeLine: ignoreLine },
            wallClock
        }),
        wallClock
    });
    const snapshot = command.snapshots === null ? null : await prepareSnapshotExecution(command.snapshots);
    return async function executeInReplayContext(plan, options) {
        return await withReplayWire(command.replay, async function executeAssignment() {
            return await withAnalysisCollection(
                assignedAnalysisCollection(assignment),
                async function runAssignment() {
                    return options === undefined ? await execute(plan) : await execute(plan, {
                        ...options,
                        runtimePolicy: snapshotRuntimePolicy(options.runtimePolicy ?? null, snapshot)
                    });
                }
            );
        });
    };
}

export function createSupervisedChildReporter(host: SupervisedChildReporterHost): DefinedReporter {
    return defineSynchronousEventReporter('supervised-child-ipc', function sendEvent(event) {
        if (event.kind !== 'run-start' && event.kind !== 'run-end') {
            host.send({ event, kind: 'event' });
        }
        return undefined;
    });
}
