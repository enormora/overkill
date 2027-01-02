import { suite, table } from '@overkill-dev/test';
import { observationCase } from '../test-support/observation-lifetime.ts';
import { childProcessLeakError } from './child-process-leak.ts';
import { createExecutionSupervision } from './execution-supervision-state.ts';

export const testNode = suite('child process leaks', [
    table({
        title: 'stop the run only when the child survives',
        cases: [ true, false ],
        caseTitle(terminated) {
            return terminated ? 'terminated' : 'surviving';
        },
        test(scope) {
            const supervision = createExecutionSupervision();
            const testCase = observationCase();
            const error = childProcessLeakError(testCase, { command: 'node', pid: 7, terminated: scope.parameters });
            supervision.recordRunnerError(error);
            scope.assert.equal(supervision.acceptsNewCases(), scope.parameters);
            scope.assert.equal(error.attributedToWork, testCase.workId);
            return scope.assert.collect();
        }
    })
]);
