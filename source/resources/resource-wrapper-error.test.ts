import { suite, test } from '@overkill-dev/test';
import { CaseRunnerError } from '../test-backbone/runner-error.ts';
import { resourceLifecycleError } from './resource-lifecycle-error.ts';
import { resourceWrapperErrorFromUnknown, resourceWrapperLifecycleError } from './resource-wrapper-error.ts';

const rootCause = new Error('root cause');
const lifecycleError = resourceLifecycleError('Lifecycle failed.', [
    { cause: rootCause, phase: 'acquire', resourceName: 'database' }
], rootCause);

export const testNode = suite('Resource wrapper errors', [
    test('report the root cause of a lifecycle error', function (scope) {
        scope.assert.equal(resourceWrapperLifecycleError('Fixture failed.', lifecycleError).cause, rootCause);
        return scope.assert.collect();
    }),
    test('state the root cause in the reported message', function (scope) {
        const error = resourceWrapperLifecycleError('Fixture failed.', lifecycleError);
        const testId = { file: null, params: null, suite: [], title: 'uses database' };
        const reported = error.runnerError(testId, {
            case: testId,
            familyVariant: null,
            runtimes: [],
            workload: null
        });
        scope.assert.equal(reported.message, 'Fixture failed: root cause');
        return scope.assert.collect();
    }),
    test('keep an error that already is a runner error', function (scope) {
        const runnerError = new CaseRunnerError('Already wrapped.', { cause: rootCause, subtype: 'fixture' });
        scope.assert.equal(resourceWrapperErrorFromUnknown('Fixture failed.', runnerError), runnerError);
        return scope.assert.collect();
    }),
    test('unwrap a lifecycle error of unknown origin', function (scope) {
        scope.assert.equal(resourceWrapperErrorFromUnknown('Fixture failed.', lifecycleError).cause, rootCause);
        return scope.assert.collect();
    }),
    test('keep any other thrown value as the cause', function (scope) {
        const ordinaryCause = new Error('ordinary cause');
        scope.assert.equal(resourceWrapperErrorFromUnknown('Fixture failed.', ordinaryCause).cause, ordinaryCause);
        return scope.assert.collect();
    })
]);
