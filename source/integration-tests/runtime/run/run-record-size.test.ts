import { suite, test, type TestScope } from '@overkill-dev/test';
import type { CapturedOutputArtifact } from '../../../engine/run-artifact.ts';
import { recordFixture } from '../../../test-support/run-record-session-fixture.ts';
import { runResultFactory } from '../../../test-support/run-result-factory.ts';

const textBytes = 67_108_864;
const artifactsBeyondStringLimit = 9;

function largeOutputs(): readonly CapturedOutputArtifact[] {
    const text = 'a'.repeat(textBytes);
    return Array.from({ length: artifactsBeyondStringLimit }, function output(_entry, sequence) {
        return {
            id: {
                attempt: null,
                familyVariant: null,
                runtimes: [],
                scope: { kind: 'run' },
                sequence,
                subtype: 'log-capture',
                workload: null
            },
            payload: {
                byteLength: textBytes,
                capture: 'automatic',
                capturedAtMicroseconds: 0,
                completeness: 'best-effort',
                kind: 'captured-output',
                stream: 'stdout',
                text,
                truncated: false
            },
            source: 'boundary-captured'
        };
    });
}

export const testNode = suite('Run record size', [
    test('omits output from a record that exceeds the maximum string length', async function (scope: TestScope) {
        const { session } = recordFixture([]);
        await session.start(null);
        const result = await session.checkpointResult(runResultFactory.build({ artifacts: largeOutputs() }));
        scope.assert.deepEqual(result.runnerErrors, []);
        const [ artifact ] = result.artifacts;
        scope.require.defined(artifact);
        scope.assert.partialDeepEqual<unknown, unknown>(artifact.payload, { omission: 'storage-limit', text: '' });
        return scope.assert.collect();
    })
]);
