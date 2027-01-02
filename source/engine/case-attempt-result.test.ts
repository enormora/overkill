import { suite, table } from '@overkill-dev/test';
import { createTerminalCase } from '../test-backbone/case-completion.ts';
import { observationCase } from '../test-support/observation-lifetime.ts';
import { caseResultWithPolicyErrors } from './case-attempt-result.ts';
import { childProcessLeakError } from './child-process-leak.ts';

export const testNode = suite('case results with a leftover child process', [
    table({
        title: 'have the verdict',
        cases: [
            { verdict: 'crashed', expected: 'crashed' },
            { verdict: 'process-exhausted', expected: 'process-exhausted' },
            { verdict: 'pass', expected: 'runtime-policy' }
        ] as const,
        caseTitle({ verdict, expected }) {
            return `${expected} after ${verdict}`;
        },
        test(scope) {
            const testCase = observationCase();
            const { result } = createTerminalCase(testCase, scope.parameters.verdict, 0, null);
            const leak = childProcessLeakError(testCase, { command: 'node', pid: 7, terminated: true });
            scope.assert.equal(caseResultWithPolicyErrors(result, [ leak ]).verdict, scope.parameters.expected);
            return scope.assert.collect();
        }
    })
]);
