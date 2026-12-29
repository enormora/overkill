import { suite, test } from '@overkill-dev/test';
import { defaultFailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';
import type { RunResult } from '../engine/run-result.ts';
import type { BodyErrorTestFailure } from '../test-backbone/test-result.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { recordedRunResult } from './run-record-result.ts';
import { projectTransportResult } from './transport-thrown-evidence.ts';

installNodePlatform();

function bodyFailure(result: RunResult): BodyErrorTestFailure {
    const outcome = result.perTest[0]?.outcome;
    if (outcome?.kind !== 'fail') {
        throw new TypeError('Expected a failing outcome.');
    }
    const failure = outcome.failures[0];
    if (failure.kind !== 'body-error') {
        throw new TypeError('Expected a body error.');
    }
    return failure;
}

export const testNode = suite('Transport thrown evidence', [
    test('projects thrown values before transport without changing the live outcome', function (scope) {
        const error = { message: 'test', name: 'Error', stack: null, thrown: new Error('test') };
        const live = runResultFactory.build({
            perTest: [ { outcome: { kind: 'fail', failures: [ { kind: 'body-error', error } ] } } ]
        });
        const projected = projectTransportResult(live, defaultFailureArtifactPolicy);
        scope.assert.equal(bodyFailure(live).error.thrownEncoding, undefined);
        scope.assert.equal(bodyFailure(projected).error.thrownEncoding, 'serialized');
        scope.assert.deepEqual<unknown, unknown>(
            recordedRunResult(projected).perTest[0]?.outcome,
            recordedRunResult(live).perTest[0]?.outcome
        );
        return scope.assert.collect();
    })
]);
