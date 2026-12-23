import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { suite, test } from '@overkill-dev/test';
import { runtimeStatePath } from '../../../config/types.ts';
import { createCoverageRunRecord } from '../../../run/coverage-run-record.ts';
import { createCoverageSession } from '../../../run/coverage-session.ts';
import { createNodeStorageAdmission } from '../../../run/storage-admission.ts';
import { withCoverageRecordFixture, writeNativeCoverage } from '../../../test-support/coverage-record-fixture.ts';
import { defaultRunConfig } from '../../../test-support/run-command-factory.ts';
import { runResultFactory } from '../../../test-support/run-result-factory.ts';

type CoverageAttempt = Awaited<ReturnType<typeof createCoverageRunRecord>>;
type CoverageCheck = (
    session: Awaited<ReturnType<typeof createCoverageSession>>,
    attempt: CoverageAttempt
) => Promise<void>;

async function exerciseManagedCoverage(maximumBytes: number, check: CoverageCheck): Promise<void> {
    await withCoverageRecordFixture(defaultRunConfig({}), [], async function cover(fixture) {
        const { input, dependencies } = fixture.request;
        const attempt = await createCoverageRunRecord(process.cwd(), input, dependencies, null);
        const root = path.resolve(runtimeStatePath(input.config.runtimeStateDir));
        const storage = createNodeStorageAdmission(root, {
            maxRunBytes: maximumBytes,
            maxStoreBytes: maximumBytes,
            lockTimeoutMilliseconds: 5000
        }, attempt.record.id);
        await storage.beginRun(attempt.record.id, 0, 'policy');
        const session = await createCoverageSession({
            ...attempt.sessionRequest,
            coverage: { ...attempt.sessionRequest.coverage, outputs: [ 'html' ] },
            processModel: 'supervised-process'
        }, storage);
        try {
            await check(session, attempt);
        } finally {
            await session.dispose();
        }
    });
}

async function captureNativeFile(session: Parameters<CoverageCheck>[0]): Promise<void> {
    const directory = session.childProcess?.environment.NODE_V8_COVERAGE;
    if (directory === undefined) {
        throw new Error('Expected supervised coverage capture.');
    }
    await session.start();
    await writeNativeCoverage(directory);
}

export const testNode = suite('coverage storage admission', [
    test('rejects native coverage before writing an oversized managed file', async function (scope) {
        await exerciseManagedCoverage(64, async function checkCoverage(session, attempt) {
            await captureNativeFile(session);
            const result = await session.finalize(runResultFactory.build(), false);
            const rawFiles = await readdir(attempt.sessionRequest.paths.rawDataDirectory);
            scope.assert.deepEqual([ result.runnerErrors[0]?.subtype, rawFiles ], [ 'coverage', [] ]);
        });
        return scope.assert.collect();
    }),
    test('rejects a rendered report that cannot fit beside admitted raw data', async function (scope) {
        await exerciseManagedCoverage(1024, async function checkCoverage(session, attempt) {
            await captureNativeFile(session);
            const result = await session.finalize(runResultFactory.build(), true);
            const { coverageDirectory } = attempt.sessionRequest.paths;
            const files = await readdir(coverageDirectory, { recursive: true });
            const error = result.runnerErrors[0];
            scope.assert.deepEqual(
                [
                    error?.message.startsWith('Coverage failed: Storage budget exceeded'),
                    files.includes('html/index.html')
                ],
                [ true, false ]
            );
        });
        return scope.assert.collect();
    })
]);
