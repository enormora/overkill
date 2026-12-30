import { inspect } from 'node:util';

import { workIdentityKey, type PerTestResult, type RunnerError } from '../packages/run/run.entry-point.ts';

export function inspectedMutationCase(result: PerTestResult, runnerErrors: readonly RunnerError[]): string {
    const evidence = inspect(
        { outcome: result.outcome, attempts: result.attempts, runnerErrors },
        { depth: 6, maxArrayLength: null, breakLength: Number.POSITIVE_INFINITY }
    );
    return `${workIdentityKey(result.workId)}: ${evidence}`;
}
