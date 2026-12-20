import { suite, test, testDouble } from '@overkill-dev/test';
import {
    coverageCollectionFixture,
    coverageCollectionReport,
    coverageCollectionRequest as request
} from '../test-support/coverage-collection-fixture.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { openCoverageStorageSession, type CoverageSessionRuntime } from './coverage-session.ts';
import type { CoverageStorage } from './coverage-workspace.ts';

type SessionFixture = {
    readonly runtime: CoverageSessionRuntime;
    readonly storage: CoverageStorage;
    readonly admitted: ReadonlyMap<string, Uint8Array | string>;
    readonly external: ReadonlyMap<string, string>;
    readonly disposed: () => boolean;
};

function coverageSessionFixture(): SessionFixture {
    const coverage = coverageCollectionFixture([], undefined);
    const admitted = new Map<string, Uint8Array | string>();
    const external = new Map<string, string>();
    let disposed = false;
    return {
        admitted,
        external,
        disposed() {
            return disposed;
        },
        storage: {
            directory: '/project/state',
            async write(file, content) {
                admitted.set(file, content);
            }
        },
        runtime: {
            ...coverage.runtime,
            async createWorkspace() {
                return {
                    nativeCapture: {
                        directory: '/scratch/raw',
                        async publish() {
                            return undefined;
                        }
                    },
                    async report() {
                        return coverageCollectionReport;
                    },
                    async remove() {
                        disposed = true;
                    }
                };
            },
            async writeRaw(file, content) {
                external.set(file, content);
            },
            now() {
                return 123;
            },
            pid: 321
        }
    };
}

const rawFile = '/project/coverage/raw/coverage-321-in-process.json';
const expectedRaw = '{"result":[],"timestamp":123}';

export const testNode = suite('coverage storage session', [
    test('writes in-process coverage through admission in a managed store', async function (scope) {
        const fixture = coverageSessionFixture();
        const session = await openCoverageStorageSession(request, fixture.storage, fixture.runtime);
        await session.start();
        await session.finalize(runResultFactory.build(), true);
        await session.dispose();
        scope.assert.deepEqual(Array.from(fixture.admitted), [ [ rawFile, expectedRaw ] ]);
        return scope.assert.collect();
    }),
    test('writes external coverage through the external writer', async function (scope) {
        const fixture = coverageSessionFixture();
        const session = await openCoverageStorageSession(request, null, fixture.runtime);
        await session.start();
        await session.finalize(runResultFactory.build(), true);
        await session.dispose();
        scope.assert.deepEqual(Array.from(fixture.external), [ [ rawFile, expectedRaw ] ]);
        return scope.assert.collect();
    }),
    test('removes its workspace when coverage paths cannot be prepared', async function (scope) {
        const fixture = coverageSessionFixture();
        const unavailable = new Error('Coverage output is unavailable.');
        const [ outcome ] = await Promise.allSettled([ openCoverageStorageSession(request, fixture.storage, {
            ...fixture.runtime,
            createPaths: testDouble.throws(unavailable)
        }) ]);
        scope.assert.deepEqual([ outcome, fixture.disposed() ], [ { status: 'rejected', reason: unavailable }, true ]);
        return scope.assert.collect();
    }),
    test('removes its workspace when the session is disposed', async function (scope) {
        const fixture = coverageSessionFixture();
        const session = await openCoverageStorageSession(request, fixture.storage, fixture.runtime);
        await session.dispose();
        scope.assert.true(fixture.disposed());
        return scope.assert.collect();
    })
]);
