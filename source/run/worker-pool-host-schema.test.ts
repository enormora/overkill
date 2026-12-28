import { suite, test } from '@overkill-dev/test';
import { createDefaultWorkId } from '../test-backbone/identity.ts';
import { workerPoolHostCommandSchema } from './worker-pool-host-command-schema.ts';
import { workerPoolHostMessageSchema } from './worker-pool-host-protocol-schema.ts';

export const testNode = suite('Worker host payload schemas', [
    test('host task payloads cannot claim an unchecked work identity', function (scope) {
        const parsed = workerPoolHostCommandSchema.safeParse({
            kind: 'run-task',
            taskId: 'task',
            task: { workloadInputs: [], kind: 'run', assignedWork: [ { file: 'case.ts', index: 0 } ] }
        });
        scope.assert.false(parsed.success);
        return scope.assert.collect();
    }),
    test('host diagnostics are validated while task results remain explicitly opaque', function (scope) {
        scope.assert.false(
            workerPoolHostMessageSchema
                .safeParse({
                    kind: 'task-message',
                    taskId: 'task',
                    message: {
                        kind: 'event',
                        event: {
                            kind: 'test-start',
                            case: createDefaultWorkId({ file: null, params: null, suite: [], title: 'case' })
                                .case
                        }
                    }
                })
                .success
        );
        const result = { deliberatelyOpaque: [ 'value' ] };
        scope.assert.deepEqual(
            workerPoolHostMessageSchema.parse({ kind: 'task-result', taskId: 'task', result }),
            { kind: 'task-result', taskId: 'task', result }
        );
        return scope
            .assert
            .collect();
    })
]);
