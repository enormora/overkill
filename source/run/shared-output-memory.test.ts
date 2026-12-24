import { suite, test } from '@overkill-dev/test';
import { createRunEvidenceMemory, withRunEvidenceMemory } from './run-evidence-memory.ts';
import { createSupervisedRunState, type SupervisedRunState } from './supervised-run-state.ts';

const outputLimitBytes = 65_536;
const runLimitBytes = 4096;

type OutputSize = readonly [byteLength: number, truncated: boolean];

function outputSizes(state: SupervisedRunState): readonly OutputSize[] {
    return state.artifacts().flatMap(function outputSize(artifact) {
        return artifact.payload.kind === 'captured-output'
            ? [ [ artifact.payload.byteLength, artifact.payload.truncated ] ]
            : [];
    });
}

export const testNode = suite('Shared output memory', [
    test('worker states of one run draw from the same memory', async function (scope) {
        const states = await withRunEvidenceMemory(
            createRunEvidenceMemory(runLimitBytes),
            async function captureInTwoWorkers() {
                const first = createSupervisedRunState('all', outputLimitBytes);
                const second = createSupervisedRunState('all', outputLimitBytes);
                first.recordCapturedOutput('stdout', Buffer.alloc(runLimitBytes, 'a'), 1);
                second.recordCapturedOutput('stdout', Buffer.from('late'), 2);
                return { first, second };
            }
        );
        const [ firstOutput ] = outputSizes(states.first);
        scope.assert.equal(firstOutput?.[1], true);
        scope.assert.deepEqual(outputSizes(states.second), [ [ 0, true ] ]);
        return scope.assert.collect();
    }),
    test('small writes are charged for their artifact envelope', async function (scope) {
        const state = await withRunEvidenceMemory(
            createRunEvidenceMemory(runLimitBytes),
            async function captureManyLines() {
                const worker = createSupervisedRunState('all', outputLimitBytes);
                for (let line = 0; line < 100; line += 1) {
                    worker.recordCapturedOutput('stdout', Buffer.from('x\n'), line);
                }
                return worker;
            }
        );
        scope.assert.equal(JSON.stringify(state.artifacts()).length < runLimitBytes * 2, true);
        scope.assert.deepEqual(outputSizes(state).slice(-1), [ [ 0, true ] ]);
        return scope.assert.collect();
    })
]);
