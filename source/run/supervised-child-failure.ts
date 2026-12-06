import { markRunStop } from '../engine/run-result.ts';
import type { SupervisedChildProcess } from './supervised-child-process.ts';
import { captureCrashEvidence } from './supervised-run-process-policy.ts';
import type { SupervisedRunState } from './supervised-run-state.ts';

type ProtocolInterruption = {
    readonly restricted: boolean;
    readonly termination: 'cancelled' | 'transport';
};

export function recordChildProtocolFailure(
    state: SupervisedRunState,
    reason: string,
    observedAtMicroseconds: number,
    interruption: ProtocolInterruption
): void {
    const activeAttempts = Array.from(state.activeCases.values(), function affectedAttempt(active) {
        return { attempt: active.attempt, case: active.id, work: active.workId };
    });

    state.recordRunnerError(markRunStop({
        attributedTo: null,
        attributedToAttempt: null,
        attributedToWork: null,
        cause: {
            activeAttempts,
            capability: 'child-process',
            reason,
            strictness: 'observed',
            ...interruption.termination === 'cancelled' ? { termination: 'cancelled' } : {}
        },
        diagnostics: [ { label: 'strictness', value: 'observed' } ],
        message: reason,
        subtype: interruption.restricted ? 'runtime-policy' : 'crash'
    }, 'interrupted'));
    state.recordTerminalActiveCases('crashed', observedAtMicroseconds);
}

export function recordPrematureChildExit(
    child: SupervisedChildProcess,
    state: SupervisedRunState,
    observedAtMicroseconds: number
): void {
    state.recordBoundaryFailure({
        kind: 'worker-crash',
        reason: 'premature-exit',
        exitCode: child.exitCode,
        signal: child.signalCode,
        coreDumpPath: null,
        nativeAddons: null
    });
    const code = String(child.exitCode);
    const signal = String(child.signalCode);

    state.recordRunnerError(markRunStop({
        ...captureCrashEvidence(
            state,
            `Supervised child terminated without successful protocol completion (code: ${code}, signal: ${signal}).`
        ),
        diagnostics: [ { label: 'exit-code', value: code }, { label: 'signal', value: signal } ]
    }, 'interrupted'));
    state.recordTerminalActiveCases('crashed', observedAtMicroseconds);
}
