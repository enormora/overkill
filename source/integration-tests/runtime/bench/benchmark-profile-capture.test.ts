import { suite, table, test } from '@overkill-dev/test';
import type { BenchmarkProfileKind } from '../../../engine/benchmark-profiling.ts';
import { profileExtension } from '../../../run/benchmark-profile-evidence.ts';
import { createStoredValue } from '../../../stored-value.ts';
import { openProfileSession, type ProfileScheduler } from '../../../bench/benchmark-profile-capture.ts';
import { startRequestedChildProfile } from '../../../bench/child-profile-capture.ts';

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
    })
]);
