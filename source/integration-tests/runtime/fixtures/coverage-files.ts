import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { CoverageArtifact } from '../../../packages/engine/engine.entry-point.ts';
import { generateCoverageReports } from '../../../run/coverage-reporting.ts';

export async function loadCoverageFixtures(): Promise<void> {
    await Promise.all([
        import('./coverage-source.ts'),
        import('./coverage-generics.ts'),
        import('./coverage-types.ts'),
        import('./coverage-unloaded.ts')
    ]);
}

export async function reportAllCoverageSources(
    coverage: CoverageArtifact['payload'],
    excludedFixture: string
): Promise<string> {
    const coverageDirectory = path.join(path.resolve(coverage.directory), 'all-files');

    await generateCoverageReports({
        coverageDirectory,
        outputs: [ 'lcov' ],
        projectRoot: process.cwd(),
        rawDataDirectory: path.resolve(coverage.rawDataDirectory),
        sourceScope: {
            exclude: [ '**/*.test.ts' ],
            excludedFiles: new Set([ path.resolve(excludedFixture) ]),
            include: [ 'source/integration-tests/runtime/fixtures/coverage-*.ts' ],
            mode: 'all'
        }
    });

    return await readFile(path.join(coverageDirectory, 'lcov.info'), 'utf8');
}
