import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, table } from '@overkill-dev/test';

import typescript from 'typescript';
import { createCoverageTranspiler } from '../../../test-support/coverage-transpilation.ts';

import {
    collectCoverageScript,
    withCoverageSources,
    type CoverageSourceFixture
} from '../../../test-support/coverage-source-fixture.ts';
import { generateCoverageReports, type CoverageReportRequest } from '../../../run/coverage-reporting.ts';

const transformCoverageFixture = createCoverageTranspiler(typescript);
const original = [
    'export function covered(): number {',
    '    return 42;',
    '}',
    'export function uncovered(): number {',
    '    return 7;',
    '}',
    'covered();',
    ''
]
    .join('\n');
const compiled = transformCoverageFixture(original, {
    filePath: 'src/value.ts',
    sourceMapOptions: { compiledFilename: 'generated/compiled.mjs' }
});
const map = { ...compiled.sourceMap, sources: [ '../src/value.ts' ], sourcesContent: [ original ] };
const mappedScript = `${compiled.code}\n//# sourceMappingURL=../maps/compiled.map\n`;

const assertOriginalCoverage = defineCompositeAssertion({
    name: 'original coverage',
    async assert(check, fixture: CoverageSourceFixture, sourceScope: CoverageReportRequest['sourceScope']) {
        const report = await generateCoverageReports({ ...fixture, outputs: [ 'lcov' ], sourceScope });
        const lcov = await readFile(path.join(fixture.coverageDirectory, 'lcov.info'), 'utf8');
        return check.group([
            check.includes(lcov, 'value.ts'),
            check.false(lcov.includes('compiled.mjs')),
            check.includes(lcov, 'DA:2,1\n'),
            check.includes(lcov, 'DA:5,0\n'),
            check.equal(report.summary.functions.total, 2),
            check.equal(report.summary.functions.covered, 1)
        ]);
    }
});

const validMapTests = table({
    title: 'source map resolution',
    cases: [
        { style: 'external', mode: 'loaded' },
        { style: 'indexed', mode: 'all' }
    ] as const,
    caseTitle(parameters) {
        return `${parameters.mode} coverage resolves ${parameters.style} source maps before source selection`;
    },
    async test(scope) {
        const { style, mode } = scope.parameters;
        const data = style === 'indexed'
            ? { version: 3, sections: [ { offset: { line: 0, column: 0 }, map } ] }
            : map;

        await withCoverageSources([
            { file: 'src/value.ts', loaded: false, source: original },
            { file: 'generated/compiled.mjs', loaded: false, source: mappedScript },
            { file: 'maps/compiled.map', loaded: false, source: JSON.stringify(data) }
        ], async function verifyMap(fixture) {
            await collectCoverageScript(fixture, 'generated/compiled.mjs');
            await scope.assert(
                assertOriginalCoverage,
                fixture,
                mode === 'all'
                    ? {
                        exclude: [ 'generated/**' ],
                        excludedFiles: new Set<string>(),
                        include: [ 'src/**/*.ts' ],
                        mode
                    }
                    : { exclude: [ 'generated/**' ], excludedFiles: new Set<string>(), mode: 'loaded' }
            );
        });
        return scope.assert.collect();
    }
});

const invalidMaps = [
    {
        title: 'missing reference',
        script: `${compiled.code}\n//# sourceMappingURL=missing.map\n`,
        data: null,
        mapFile: 'generated/missing.map',
        reason(mapPath: string) {
            return `Error: ENOENT: no such file or directory, open '${mapPath}'`;
        }
    },
    {
        title: 'malformed JSON',
        script: mappedScript,
        data: '{',
        mapFile: 'maps/compiled.map',
        reason() {
            return "SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)";
        }
    }
];

export const testNode = suite('Coverage source map', [
    validMapTests,
    table({
        title: 'rejects invalid source maps without falling back to JavaScript',
        cases: invalidMaps,
        caseTitle(scenario) {
            return scenario.title;
        },
        async test(scope) {
            const scenario = scope.parameters;

            await withCoverageSources([
                { file: 'src/value.ts', loaded: false, source: original },
                { file: 'generated/compiled.mjs', loaded: true, source: scenario.script },
                ...scenario.data === null
                    ? []
                    : [ { file: 'maps/compiled.map', loaded: false, source: scenario.data } ]
            ], async function verifyFailure(fixture) {
                const scriptUrl = pathToFileURL(path.join(fixture.projectRoot, 'generated/compiled.mjs')).href;
                const mapPath = path.join(fixture.projectRoot, scenario.mapFile);
                const mapFailure = `Source map ${pathToFileURL(mapPath).href} failed: ${scenario.reason(mapPath)}`;
                await scope.assert.rejects(async function reportBrokenMap() {
                    await generateCoverageReports({
                        ...fixture,
                        outputs: [],
                        sourceScope: {
                            exclude: [],
                            excludedFiles: new Set<string>(),
                            include: [ 'src/**/*.ts' ],
                            mode: 'all'
                        }
                    });
                }, { message: `Coverage source map failed for ${scriptUrl}: Error: ${mapFailure}` });
            });
            return scope.assert.collect();
        }
    })
]);
