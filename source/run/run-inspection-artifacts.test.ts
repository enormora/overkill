import { suite, table, test } from '@overkill-dev/test';
import { mergeRecordFixture } from '../test-support/merge-record-fixture.ts';
import { detailedInspectionRecordSchema, type DetailedInspectionRecord } from './merge-results-schema.ts';
import { inspectStoredArtifacts } from './run-inspection-artifacts.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';

const directory = '/project/.overkill';

function retainedRecord(projectRoot: string): DetailedInspectionRecord {
    const stored = mergeRecordFixture('retained', 1, 0);
    return detailedInspectionRecordSchema.parse({
        ...stored,
        startedAt: '2026-01-01T00:00:00.000Z',
        facts: { ...stored.facts, environment: { ...stored.facts.environment, projectRoot } }
    });
}

function attach(path: string): RunRecordArtifact {
    return {
        id: {
            subtype: 'attachment',
            scope: { kind: 'run' },
            attempt: null,
            runtimes: [],
            familyVariant: null,
            workload: null,
            sequence: 0
        },
        source: 'native',
        payload: {
            kind: 'runtime-attachment',
            name: 'retained attachment',
            mediaType: 'text/plain',
            content: { kind: 'file', path, byteLength: 3, completion: { kind: 'complete' } },
            capture: 'opt-in',
            producer: { kind: 'case' },
            capturedAtMicroseconds: 1
        }
    };
}

const access = {
    async realpath(path: string) {
        if (path.endsWith('broken')) {
            throw new Error('Artifact file is absent.');
        }
        return path.endsWith('outside-link') ? '/outside/attachment.txt' : path;
    },
    async stat(path: string) {
        return {
            isDirectory() {
                return path.endsWith('directory');
            },
            isFile() {
                return path.endsWith('allowed.txt');
            }
        };
    }
};

export const testNode = suite('retained inspection artifact availability', [
    table({
        title: 'binds portable locations to the store independently of recorded origin',
        cases: [
            { path: 'allowed.txt', expected: 'available', kind: 'store-relative' },
            { path: 'outside-link', expected: 'unavailable', kind: 'store-relative' },
            { path: '/project/.overkill/allowed.txt', expected: 'unavailable', kind: 'external' }
        ] as const,
        async test(scope) {
            const { path, expected, kind } = scope.parameters;
            const artifacts = await inspectStoredArtifacts({
                directory,
                record: { ...retainedRecord('/removed-worktree'), version: 3 },
                artifacts: [ { artifact: attach(path), ordinal: 0 } ]
            }, access);
            scope.assert.partialDeepEqual(artifacts, [ {
                files: [ { path, availability: expected, location: { kind, path } } ]
            } ]);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'inspects only file references inside the canonical store',
        cases: [
            { projectRoot: '/project', path: '.overkill/allowed.txt', expected: 'available' },
            { projectRoot: '/project', path: '.overkill/broken', expected: 'unavailable' },
            { projectRoot: '/project', path: '.overkill/outside-link', expected: 'unavailable' },
            { projectRoot: '/project', path: '.overkill/directory', expected: 'unavailable' },
            { projectRoot: '/project', path: 'allowed.txt', expected: 'unavailable' },
            { projectRoot: 'relative', path: '.overkill/allowed.txt', expected: 'unavailable' }
        ],
        async test(scope) {
            const { projectRoot, path, expected } = scope.parameters;
            const artifacts = await inspectStoredArtifacts({
                directory,
                record: retainedRecord(projectRoot),
                artifacts: [ { artifact: attach(path), ordinal: 0 } ]
            }, access);
            scope.assert.partialDeepEqual(artifacts, [ {
                availability: expected,
                files: [ { path, availability: expected, location: null } ]
            } ]);
            return scope.assert.collect();
        }
    }),
    test('skips file access when no reference was selected', async function (scope) {
        const observed = await inspectStoredArtifacts({
            directory: '/broken',
            record: retainedRecord('/project'),
            artifacts: []
        }, access);
        scope.assert.deepEqual(observed, []);
        return scope.assert.collect();
    })
]);
