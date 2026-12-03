import { suite, table, test } from '@overkill-dev/test';
import type { BenchmarkProfileKind } from '../engine/benchmark-profiling.ts';
import { describeProfileFailure, profileExtension } from '../run/benchmark-profile-evidence.ts';
import { createStoredValue } from '../stored-value.ts';
import { profileTarget, profileWindow } from '../test-support/benchmark-profile-fixture.ts';
import {
    describeCapture,
    openProfileSession,
    type ProfileScheduler,
    type WindowEnd
} from './benchmark-profile-capture.ts';
import { startRequestedChildProfile } from './child-profile-capture.ts';

const ignoreDeadline: ProfileScheduler = function ignoreDeadline() {
    return function cancel() {
        return undefined;
    };
};

type ChildCapture = {
    readonly profile: string;
    readonly unchanged: boolean;
    readonly metadata: unknown;
    readonly path: string;
};

function captureChild(kind: BenchmarkProfileKind): ChildCapture {
    const location = '/staging/profile';
    const files = new Map<string, string>();
    const stop = startRequestedChildProfile({ kind, location }, function retain(path, value) {
        files.set(path, value);
    }, ignoreDeadline);
    stop();
    const path = `${location}.${profileExtension(kind)}`;
    const profile = files.get(path) ?? '';
    stop();
    return {
        profile,
        path,
        unchanged: files.get(path) === profile,
        metadata: JSON.parse(files.get(`${location}.json`) ?? 'null')
    };
}

function captureEnd(name: string): WindowEnd {
    if (name === 'runtime failure') {
        return { window: profileWindow, reason: 'V8 did not return samples.' };
    }
    return {
        window: profileWindow,
        profile: name === 'byte limit' ? 'x'.repeat(10_485_761) : '{"samples":[]}'
    };
}

export const testNode = suite('native benchmark profile capture', [
    table({
        title: 'stops capture and retains a native payload only once',
        cases: [
            { kind: 'cpu', nativeField: 'nodes' },
            { kind: 'heap', nativeField: 'head' }
        ] as const,
        caseTitle({ kind }) {
            return kind;
        },
        test(scope) {
            const { kind, nativeField } = scope.parameters;
            const { profile, unchanged, metadata, path } = captureChild(kind);
            scope.assert.true(unchanged);
            scope.assert.includes(profile, JSON.stringify(nativeField));
            scope.assert.partialDeepEqual(metadata, { status: 'captured', path, target: { kind: 'node-child' } });
            return scope.assert.collect();
        }
    }),
    test('closes the capture window without stopping V8 twice', function (scope) {
        const deadline = createStoredValue<() => void>(function idle() {
            return undefined;
        });
        const session = openProfileSession('cpu', function schedule(expire, milliseconds) {
            scope.assert.equal(milliseconds, 1000);
            deadline.write(expire);
            return function cancel() {
                return undefined;
            };
        });
        scope.assert.true(session.isOpen());
        deadline.read()();
        scope.assert.false(session.isOpen());
        const first = session.stop();
        scope.assert.deepEqual(session.stop(), first);
        return scope.assert.collect();
    }),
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
