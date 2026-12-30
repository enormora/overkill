import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { schemaIssueMessage } from '../../../test-support/schema-issue-message.ts';
import { createCaseId, createDefaultWorkId } from '../../../test-backbone/identity.ts';
import { createPerformanceBaselineStore, performanceBaselineKey } from '../../../baselines/performance-store.ts';
import {
    performanceBaselineIdentity,
    type StoredPerformanceBaseline
} from '../../../baselines/performance-baseline.ts';

const baseline: StoredPerformanceBaseline = {
    normalization: null,
    measurement: null,
    adapter: 'duration',
    expected: {
        calibration: { context: {}, kind: 'comparable', machineClass: 'test-host', metadata: {} },
        value: { maximum: 100 }
    },
    profile: 'startup',
    subtype: 'performance-baseline',
    version: 1,
    work: createDefaultWorkId(createCaseId('startup.bench.ts', [], 'starts', null))
};

type StoreFixture = {
    readonly directory: string;
    readonly store: Awaited<ReturnType<typeof createPerformanceBaselineStore>>;
};

async function withStore<Value>(
    run: (input: StoreFixture) => Promise<Value>
): Promise<Value> {
    const directory = await mkdtemp(path.join(tmpdir(), 'overkill-baselines-'));
    try {
        return await run({
            directory,
            store: await createPerformanceBaselineStore({
                directory: 'baselines',
                maxBytes: 4096,
                projectRoot: directory
            })
        });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

const assertRemoval = defineCompositeAssertion({
    name: 'removal',
    async assert(check, fixture: StoreFixture, other: StoredPerformanceBaseline, updated: StoredPerformanceBaseline) {
        const { directory, store } = fixture;
        await store.apply({ baseline: updated, kind: 'remove' });
        const remaining = await store.list();
        const initialChecks = check.deepEqual(
            remaining.map(function storedValue(entry) {
                return entry.baseline;
            }),
            [ other ]
        );
        const names = await readdir(path.join(directory, 'baselines', 'performance'));
        return check.group([ initialChecks, check.equal(names.length, 1) ]);
    }
});

const assertPersistedBaseline = defineCompositeAssertion({
    name: 'persisted baseline',
    async assert(check, filePath: string, expected: StoredPerformanceBaseline) {
        const content = await readFile(filePath, 'utf8');
        const persisted: unknown = JSON.parse(content);
        return check.group([ check.deepEqual(persisted, expected) ]);
    }
});

export const testNode = suite('performance baseline storage', [
    test('lists an absent store without creating files', async function (scope) {
        await withStore(async function inspectAbsentStore({ directory, store }) {
            scope.assert.deepEqual(await store.list(), []);
            scope.assert.deepEqual(await readdir(directory), []);
        });
        return scope.assert.collect();
    }),
    test(
        'creates, replaces, and removes an identity without touching another machine class',
        async function (scope) {
            await withStore(async function reconcileStore({ directory, store }) {
                const other = {
                    ...baseline,
                    expected: {
                        ...baseline.expected,
                        calibration: { ...baseline.expected.calibration, machineClass: 'another-host' }
                    }
                };
                const updated = { ...baseline, expected: { ...baseline.expected, value: { maximum: 200 } } };
                await store.apply({ baseline, kind: 'create' });
                await store.apply({ baseline: other, kind: 'create' });
                scope.assert.notEqual(
                    performanceBaselineKey(performanceBaselineIdentity(baseline)),
                    performanceBaselineKey(performanceBaselineIdentity(other))
                );
                await store.apply({ baseline: updated, kind: 'update', previous: baseline });
                const replaced = await store.list();
                scope.assert.deepEqual(
                    replaced
                        .map(function expectedValue(entry) {
                            return entry.baseline.expected.value;
                        })
                        .toSorted(function byMaximum(left, right) {
                            return JSON.stringify(left).localeCompare(JSON.stringify(right));
                        }),
                    [ { maximum: 100 }, { maximum: 200 } ]
                );
                await scope.assert(assertRemoval, { directory, store }, other, updated);
            });
            return scope.assert.collect();
        }
    ),
    test(
        'refuses exclusive creation and preserves an externally changed expectation',
        async function (scope: TestScope) {
            await withStore(async function preserveEditedStore({ directory, store }) {
                await store.apply({ baseline, kind: 'create' });
                await scope.assert.rejects(async function duplicateCreate() {
                    await store.apply({ baseline, kind: 'create' });
                }, { message: 'Baseline changed during execution. Run the command again.' });
                const [ entry ] = await store.list();
                scope.require.defined(entry);
                const filePath = path.join(directory, entry.path);
                const edited = { ...baseline, expected: { ...baseline.expected, value: { maximum: 500 } } };
                await writeFile(filePath, JSON.stringify(edited));
                await scope.assert.rejects(async function replaceEditedBaseline() {
                    await store.apply({ baseline, kind: 'update', previous: baseline });
                }, { message: 'Baseline changed during execution. Run the command again.' });
                await scope.assert(assertPersistedBaseline, filePath, edited);
            });
            return scope.assert.collect();
        }
    ),
    test(
        'rejects directories that escape the project root, including symlink targets',
        async function (scope) {
            await withStore(async function rejectEscapedStore({ directory }) {
                for (const location of [ '../escaped-baselines', 'escaped-baselines' ]) {
                    if (location === 'escaped-baselines') {
                        await symlink(tmpdir(), path.join(directory, location));
                    }
                    await scope.assert.rejects(async function outsideRoot() {
                        await createPerformanceBaselineStore({
                            directory: location,
                            maxBytes: 4096,
                            projectRoot: directory
                        });
                    }, { message: 'Baseline directory must remain inside the project root.' });
                }
            });
            return scope.assert.collect();
        }
    ),
    test('rejects non-directory ancestors and non-directory stores', async function (scope) {
        await withStore(async function rejectFilesAsDirectories({ directory, store }) {
            await mkdir(path.join(directory, 'baselines'));
            await writeFile(path.join(directory, 'baselines', 'performance'), 'not a directory');
            await scope.assert.rejects(async function listFile() {
                await store.list();
            }, { code: 'ENOTDIR' });
            await writeFile(path.join(directory, 'blocked'), 'not a directory');
            await scope.assert.rejects(async function blockedAncestor() {
                await createPerformanceBaselineStore({
                    directory: 'blocked/baselines',
                    maxBytes: 4096,
                    projectRoot: directory
                });
            }, { code: 'ENOTDIR' });
        });
        return scope.assert.collect();
    }),
    test('rejects non-file entries', async function (scope: TestScope) {
        await withStore(async function rejectDirectoryEntry({ directory, store }) {
            await store.apply({ baseline, kind: 'create' });
            const [ entry ] = await store.list();
            scope.require.defined(entry);
            const filePath = path.join(directory, entry.path);
            await rm(filePath);
            await mkdir(filePath);
            await scope.assert.rejects(async function directoryEntry() {
                await store.list();
            }, { message: `Invalid baseline file: ${path.basename(filePath)}` });
        });
        return scope.assert.collect();
    }),
    test('rejects filenames that do not match persisted identities', async function (scope: TestScope) {
        await withStore(async function rejectWrongIdentity({ directory, store }) {
            await store.apply({ baseline, kind: 'create' });
            const [ entry ] = await store.list();
            scope.require.defined(entry);
            const filePath = path.join(directory, entry.path);
            await rename(filePath, path.join(path.dirname(filePath), 'wrong.benchmark.json'));
            await scope.assert.rejects(async function wrongIdentity() {
                await store.list();
            }, { message: 'Baseline path does not match its identity.' });
        });
        return scope.assert.collect();
    }),
    test(
        'rejects vanished expectations and oversized writes without publishing files',
        async function (scope: TestScope) {
            await withStore(async function preserveAbsentFiles({ directory, store }) {
                await store.apply({ baseline, kind: 'create' });
                const [ entry ] = await store.list();
                scope.require.defined(entry);
                await rm(path.join(directory, entry.path));
                await scope.assert.rejects(async function vanishedExpectation() {
                    await store.apply({ baseline, kind: 'update', previous: baseline });
                }, { message: 'Baseline changed during execution. Run the command again.' });
                const bounded = await createPerformanceBaselineStore({
                    directory: 'small',
                    maxBytes: 1,
                    projectRoot: directory
                });
                await scope.assert.rejects(async function oversizedWrite() {
                    await bounded.apply({ baseline, kind: 'create' });
                }, { message: 'Baseline exceeds the configured artifact byte limit.' });
                scope.assert.deepEqual(await bounded.list(), []);
            });
            return scope.assert.collect();
        }
    ),
    test('rejects malformed and unsupported envelopes without rewriting them', async function (scope: TestScope) {
        await withStore(async function rejectInvalidStore({ directory, store }) {
            await store.apply({ baseline, kind: 'create' });
            const [ entry ] = await store.list();
            scope.require.defined(entry);
            const filePath = path.join(directory, entry.path);
            const unsupportedVersion = schemaIssueMessage([
                { code: 'invalid_value', values: [ 1 ], path: [ 'version' ], message: 'Invalid input: expected 1' }
            ]);
            const invalidEnvelopes = [
                { content: '{', matcher: { type: SyntaxError } },
                {
                    content: JSON.stringify({ ...baseline, version: 2 }),
                    matcher: { message: unsupportedVersion }
                }
            ];
            for (const { content, matcher } of invalidEnvelopes) {
                await writeFile(filePath, content);
                await scope.assert.rejects(async function listInvalidBaseline() {
                    await store.list();
                }, matcher);
                scope.assert.equal(await readFile(filePath, 'utf8'), content);
            }
        });
        return scope.assert.collect();
    })
]);
