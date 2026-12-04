import { suite, test } from '@overkill-dev/test';
import { additionalProjectInputs, frozenInputFacts, observeProjectInputs, type FrozenInputs } from './frozen-inputs.ts';

const empty: FrozenInputs = {
    files: [],
    directories: [],
    probes: [],
    directoryEntries: [],
    stats: [],
    realPaths: []
};
const config = { path: '/project/tsconfig.json', value: 'config' };
const source = { path: '/project/source.ts', value: 'source' };

export const testNode = suite('frozen compiler inputs', [
    test('retains additional paths and preserves earlier snapshots', function (scope) {
        const observed = observeProjectInputs();
        observed.retain({ ...empty, files: [ config ] });
        const before = observed.snapshot();
        observed.retain({
            ...empty,
            files: [ source, config ],
            probes: [ { path: '/project/missing.ts', value: false } ]
        });
        const after = observed.snapshot();
        scope.assert.deepEqual<unknown, unknown>(before.files, [ config ]);
        scope.assert.deepEqual<unknown, unknown>(after.files, [ source, config ]);
        scope.assert.deepEqual<unknown, unknown>(additionalProjectInputs(before, after), {
            ...empty,
            files: [ source ],
            probes: [ { path: '/project/missing.ts', value: false } ]
        });
        scope.assert.null(additionalProjectInputs(after, observed.snapshot()));
        return scope.assert.collect();
    }),
    test('reuses unchanged input facts without altering their contents', function (scope) {
        const observed = observeProjectInputs();
        observed.retain({ ...empty, files: [ config ] });
        const snapshot = observed.snapshot();
        const facts = frozenInputFacts(snapshot);
        scope.assert.deepEqual<unknown, unknown>(facts, snapshot);
        scope.assert.true(facts === frozenInputFacts(observed.snapshot()));
        return scope.assert.collect();
    }),
    test('rejects a conflicting observation of a retained path', function (scope) {
        const observed = observeProjectInputs();
        observed.retain({ ...empty, files: [ config ] });
        observed.retain({ ...empty, files: [ { ...config, value: 'changed' } ] });
        scope.assert.throws(function captureConflictingInputs() {
            return observed.snapshot();
        }, { message: /Type-test input changed after collection: \/project\/tsconfig\.json/u });
        return scope.assert.collect();
    })
]);
