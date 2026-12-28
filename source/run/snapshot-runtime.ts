import type { TestRuntimePolicy } from '../test-backbone/case-execution-context.ts';
import { workIdentityKey } from '../test-backbone/identity.ts';
import { withRunnerInfrastructure } from '../execution-ownership.ts';
import type { RunnerError } from './run-engine-primitives.ts';
import type { SnapshotRun } from './snapshot-wire.ts';
import { runWithSnapshotRun, type SnapshotExecution } from './execution-session-context.ts';
import { isSnapshotExecutionError, snapshotRunnerError } from './snapshot-error.ts';

export async function prepareSnapshotExecution(wire: SnapshotRun): Promise<SnapshotExecution> {
    const { createSnapshotExecution } = await withRunnerInfrastructure(async function loadSnapshotExecution() {
        return await import('./snapshot-attempt.ts');
    });
    return createSnapshotExecution(wire);
}

export function snapshotRuntimePolicy(
    policy: TestRuntimePolicy | null,
    snapshot: SnapshotExecution | null
): TestRuntimePolicy | null {
    if (policy === null || snapshot === null) {
        return policy;
    }
    const errors = new Map<string, RunnerError>();
    return {
        ...policy,
        async runAttempt(testCase, attempt, run) {
            try {
                return await runWithSnapshotRun(snapshot, async function executeSnapshotPolicy() {
                    return await policy.runAttempt(testCase, attempt, run);
                });
            } catch (error: unknown) {
                if (isSnapshotExecutionError(error)) {
                    errors.set(
                        `${workIdentityKey(testCase.workId)}:${attempt.index}`,
                        snapshotRunnerError(error, testCase.workId, attempt)
                    );
                }
                throw error;
            }
        },
        takeAttemptErrors(testCase, attempt) {
            const key = `${workIdentityKey(testCase.workId)}:${attempt.index}`;
            const error = errors.get(key);
            errors.delete(key);
            return [ ...policy.takeAttemptErrors(testCase, attempt), ...error === undefined ? [] : [ error ] ];
        },
        takeRunErrors() {
            const pending = Array.from(errors.values());
            errors.clear();
            return [ ...policy.takeRunErrors(), ...pending ];
        }
    };
}
