import { z } from 'zod/v4';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { RunnerError } from './run-result.ts';

export type LeftoverChildProcess = {
    readonly command: string;
    readonly pid: number;
    readonly terminated: boolean;
};
type ChildProcessLeakCause = LeftoverChildProcess & {
    readonly capability: 'async-leak';
    readonly leak: 'child-process';
    readonly phase: 'body';
    readonly strictness: 'observed';
};

const survivingLeakSchema = z.object({ leak: z.literal('child-process'), terminated: z.literal(false) });

export function leavesChildProcessRunning(error: RunnerError): boolean {
    return survivingLeakSchema.safeParse(error.cause).success;
}

export function childProcessLeakError(testCase: TestPlanCase, leftover: LeftoverChildProcess): RunnerError {
    const cause: ChildProcessLeakCause = {
        ...leftover,
        capability: 'async-leak',
        leak: 'child-process',
        phase: 'body',
        strictness: 'observed'
    };
    const consequence = leftover.terminated ? 'It was stopped.' : 'It could not be stopped, so the run ends here.';

    return {
        attributedToAttempt: null,
        attributedTo: testCase.id,
        attributedToWork: testCase.workId,
        cause,
        diagnostics: [
            { label: 'capability', value: cause.capability },
            { label: 'command', value: leftover.command },
            { label: 'pid', value: String(leftover.pid) },
            {
                label: 'hint',
                value: 'Pass scope.signal to the child process, or start it in a resource that disposes it.'
            }
        ],
        message: `Runtime policy violation: a child process was still running after the test. ${consequence}`,
        subtype: 'runtime-policy'
    };
}
