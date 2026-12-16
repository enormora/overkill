import { suite, table, test } from '@overkill-dev/test';
import { encodeMergedEvidence, encodeRecordEvidence } from './record-evidence-wire.ts';

const directory = '/project/store';

export const testNode = suite('portable evidence variants', [
    table({
        title: 'projects file-bearing payloads without changing their evidence',
        cases: [
            {
                title: 'recorded coverage report',
                payload: {
                    kind: 'coverage',
                    directory: 'store/coverage',
                    rawDataDirectory: 'store/coverage/raw',
                    reports: [ { format: 'html', path: 'store/coverage/index.html' } ]
                },
                expected: {
                    kind: 'coverage',
                    directory: { kind: 'store-relative', path: 'coverage' },
                    rawDataDirectory: { kind: 'store-relative', path: 'coverage/raw' },
                    reports: [ { format: 'html', path: { kind: 'store-relative', path: 'coverage/index.html' } } ]
                }
            },
            {
                title: 'benchmark profile',
                payload: {
                    kind: 'adapter',
                    adapter: 'overkill:benchmark-profiling',
                    facts: { profiles: [ { outcome: { status: 'captured', path: 'profiles/cpu.cpuprofile' } } ] }
                },
                expected: {
                    kind: 'adapter',
                    adapter: 'overkill:benchmark-profiling',
                    facts: {
                        profiles: [ {
                            outcome: {
                                status: 'captured',
                                path: { kind: 'external', path: '/project/profiles/cpu.cpuprofile' }
                            }
                        } ]
                    }
                }
            },
            {
                title: 'unavailable benchmark profile',
                payload: {
                    kind: 'adapter',
                    adapter: 'overkill:benchmark-profiling',
                    facts: { profiles: [ { outcome: { status: 'incomplete', path: null } } ] }
                },
                expected: {
                    kind: 'adapter',
                    adapter: 'overkill:benchmark-profiling',
                    facts: { profiles: [ { outcome: { status: 'incomplete', path: null } } ] }
                }
            },
            {
                title: 'adapter-owned facts',
                payload: { kind: 'adapter', adapter: 'custom', facts: { path: 'reference' } },
                expected: { kind: 'adapter', adapter: 'custom', facts: { path: 'reference' } }
            },
            {
                title: 'worker core dump',
                payload: { kind: 'worker-crash', coreDumpPath: 'store/process.core' },
                expected: { kind: 'worker-crash', coreDumpPath: { kind: 'store-relative', path: 'process.core' } }
            },
            {
                title: 'unavailable worker dump',
                payload: { kind: 'worker-crash', coreDumpPath: null },
                expected: { kind: 'worker-crash', coreDumpPath: null }
            }
        ],
        caseTitle(example) {
            return example.title;
        },
        test(scope) {
            const { payload, expected } = scope.parameters;
            const record = { version: 3, result: { artifacts: [ { payload } ] } };
            const stored = encodeRecordEvidence(record, directory, '/project');
            scope.assert.deepEqual(stored, { version: 3, result: { artifacts: [ { payload: expected } ] } });
            return scope.assert.collect();
        }
    }),
    test('retains the coverage location before any results are recorded', function (scope) {
        const record = {
            version: 3,
            coverage: { directory: 'store/coverage', rawDataDirectory: 'store/coverage/raw' },
            result: null
        };
        scope.assert.deepEqual(encodeRecordEvidence(record, directory, '/project'), {
            version: 3,
            coverage: {
                directory: { kind: 'store-relative', path: 'coverage' },
                rawDataDirectory: { kind: 'store-relative', path: 'coverage/raw' }
            },
            result: null
        });
        return scope.assert.collect();
    }),
    test('keeps merge lineage independent of the shard project root', function (scope) {
        const record = {
            version: 3,
            artifactSources: [ { projectRoot: '/origin', storeDirectory: null, count: 0 } ],
            lineage: [ { id: 'shard', path: '/project/store/runs/shard.json' } ],
            result: { artifacts: [] }
        };
        scope.assert.deepEqual(encodeMergedEvidence(record, directory), {
            version: 3,
            lineage: [ { id: 'shard', path: { kind: 'store-relative', path: 'runs/shard.json' } } ],
            result: { artifacts: [] }
        });
        return scope.assert.collect();
    })
]);
