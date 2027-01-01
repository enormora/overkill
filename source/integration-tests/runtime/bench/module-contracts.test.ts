import { setTimeout as startTimer, clearTimeout as clearTimer } from 'node:timers';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { acquireModuleSample } from '../../../test-support/module-sample.ts';
import { withBenchmarkTimeline } from '../../../bench/timeline-execution.ts';
import { timelineMeasurement } from '../../../bench/timeline-measurement.ts';
import { moduleMeasurement } from '../../../bench/module-measurement.ts';

async function moduleFile(cleanup: TestScope['cleanup'], name: string, source: string): Promise<URL> {
    const directory = await mkdtemp(join(tmpdir(), 'overkill-import-contract-'));
    cleanup(async function removeModule() {
        await rm(directory, { recursive: true, force: true });
    });
    const filename = join(directory, name);
    await writeFile(filename, source);
    return pathToFileURL(filename);
}

export const testNode = suite('module import failure contracts', [
    test('requires URL instances from JavaScript callers', async function (scope) {
        const lifetime = await acquireModuleSample(scope.cleanup, scope.signal);
        await scope.assert.rejects(async function stringUrl() {
            const result: unknown = Reflect.apply(lifetime.sample.measure, undefined, [ {
                kind: 'import',
                url: 'file:///fixture.mjs'
            } ]);
            return await result;
        }, { message: 'Module import requires an absolute file URL.' });
        scope.assert.throws(lifetime.ensureMeasured, {
            message: 'Each sample must await exactly one successful module import.'
        });
        return scope.assert.collect();
    }),
    test('rejects non-file URLs before launching an import', async function (scope) {
        const lifetime = await acquireModuleSample(scope.cleanup, scope.signal);
        await scope.assert.rejects(async function unsupportedUrl() {
            return await lifetime.sample.measure({ kind: 'import', url: new URL('https://example.invalid/module') });
        }, { message: 'Module import requires an absolute file URL.' });
        scope.assert.throws(lifetime.ensureMeasured, {
            message: 'Each sample must await exactly one successful module import.'
        });
        return scope.assert.collect();
    }),
    test('rejects a child that exits before reporting its import', async function (scope) {
        const url = await moduleFile(scope.cleanup, 'entry.cjs', 'process.exit(0);');
        const lifetime = await acquireModuleSample(scope.cleanup, scope.signal);
        await scope.assert.rejects(async function missingReport() {
            return await lifetime.sample.measure({ kind: 'import', url });
        }, { message: 'Module exited without an import report.' });
        scope.assert.throws(lifetime.ensureMeasured, {
            message: 'Each sample must await exactly one successful module import.'
        });
        return scope.assert.collect();
    }),
    test(
        'imports CommonJS without invoking exported functions and rejects a second import',
        async function (scope) {
            const url = await moduleFile(
                scope.cleanup,
                'entry.cjs',
                'module.exports = () => { throw new Error("export called"); };'
            );
            const lifetime = await acquireModuleSample(scope.cleanup, scope.signal);
            const request = { kind: 'import', url, nodeArguments: [ '--no-warnings' ] } as const;
            const result = await lifetime.sample.measure(request);
            scope.assert.equal(result.url, url.href);
            scope.assert.true(result.nodeArguments.includes('--no-warnings'));
            lifetime.ensureMeasured();
            await scope.assert.rejects(async function duplicate() {
                return await lifetime.sample.measure(request);
            }, {
                message: 'Each sample must import exactly one module.'
            });
            scope.assert.throws(lifetime.ensureMeasured, {
                message: 'Each sample must await exactly one successful module import.'
            });
            return scope.assert.collect();
        }
    ),
    test('rejects module evaluation failures even when the caller catches them', async function (scope) {
        const url = await moduleFile(scope.cleanup, 'entry.mjs', 'throw new Error("cold import failed");');
        const lifetime = await acquireModuleSample(scope.cleanup, scope.signal);
        await withBenchmarkTimeline(
            timelineMeasurement(moduleMeasurement(), { maximumEvents: 128 }),
            async function tracedFailure() {
                await scope.assert.rejects(async function failedImport() {
                    return await lifetime.sample.measure({ kind: 'import', url });
                }, { message: 'cold import failed' });
            }
        );
        scope.assert.throws(lifetime.ensureMeasured, {
            message: 'Each sample must await exactly one successful module import.'
        });
        return scope.assert.collect();
    }),
    test('cancels unfinished top-level evaluation through process ownership', async function (scope) {
        const url = await moduleFile(
            scope.cleanup,
            'entry.mjs',
            'await new Promise(() => { setInterval(() => {}, 100); });'
        );
        const controller = new AbortController();
        const lifetime = await acquireModuleSample(scope.cleanup, controller.signal);
        const pending = lifetime.sample.measure({ kind: 'import', url });
        const timer = startTimer(function cancelImport() {
            controller.abort(new Error('import cancelled'));
        }, 1000);
        scope.cleanup(function clearCancellation() {
            clearTimer(timer);
        });
        await scope.assert.rejects(async function cancelledImport() {
            return await pending;
        }, { message: 'import cancelled' });
        scope.assert.throws(lifetime.ensureMeasured, {
            message: 'Each sample must await exactly one successful module import.'
        });
        return scope.assert.collect();
    })
]);
