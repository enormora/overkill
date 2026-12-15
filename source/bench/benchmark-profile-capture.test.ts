import { suite, table, test } from '@overkill-dev/test';
import { describeProfileFailure } from '../run/benchmark-profile-evidence.ts';
import { profileTarget, profileWindow } from '../test-support/benchmark-profile-fixture.ts';
import { describeCapture, type WindowEnd } from './benchmark-profile-capture.ts';

function captureEnd(name: string): WindowEnd {
    if (name === 'runtime failure') {
        return { window: profileWindow, reason: 'V8 did not return samples.' };
    }
    return {
        window: profileWindow,
        profile: name === 'byte limit' ? 'x'.repeat(10_485_761) : '{"samples":[]}'
    };
}

export const testNode = suite('benchmark profile evidence', [
    table({
        title: 'retains only usable profile payloads',
        cases: [
            { name: 'runtime failure', reason: 'V8 did not return samples.', status: 'incomplete', retain: false },
            {
                name: 'byte limit',
                reason: 'Profile exceeded the file size limit.',
                status: 'incomplete',
                retain: false
            },
            {
                name: 'workload failure',
                reason: 'The workload failed during capture.',
                status: 'incomplete',
                retain: true
            },
            { name: 'complete', reason: null, status: 'captured', retain: true }
        ] as const,
        caseTitle({ name }) {
            return name;
        },
        test(scope) {
            const { name, reason, status, retain } = scope.parameters;
            const end = captureEnd(name);
            const path = '/retained/profile.cpuprofile';
            const captured = describeCapture(end, profileTarget, path, reason);
            scope.assert.equal(captured.profile, retain ? '{"samples":[]}' : null);
            scope.assert.partialDeepEqual(captured.outcome, { status, path: retain ? path : null });
            const actualReason: unknown = Reflect.get(captured.outcome, 'reason') ?? null;
            scope.assert.equal(actualReason, reason);
            return scope.assert.collect();
        }
    }),
    test('bounds diagnostic messages and handles non-error failures', function (scope) {
        const failure = new Error('x'.repeat(1024));
        scope.assert.equal(describeProfileFailure(failure), 'x'.repeat(512));
        scope.assert.equal(describeProfileFailure('unexpected'), 'Benchmark profiling failed.');
        return scope.assert.collect();
    })
]);
