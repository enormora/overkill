import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { table, suite } from '@overkill-dev/test';

import { z } from 'zod/v4';

import { collectCoverageScript, withCoverageSources } from '../../../test-support/coverage-source-fixture.ts';
import { generateCoverageReports } from '../../../run/coverage-reporting.ts';

const countsSchema = z.array(z.number());
const branchCountsVariantSchema = z.object({
    b: z.record(z.string(), countsSchema),
    f: z.record(z.string(), z.number())
});
const branchCountsSchema = z.record(z.string(), branchCountsVariantSchema);
const declarations = [
    {
        source:
            'const box = { function<Target>(value: Target): number { return value ? 10 : 20; } }; const choose = box.function;',
        title: 'generic method named function'
    },
    {
        source:
            'const box = { [["replace"][0]]<Target>(value: Target): number { return value ? 10 : 20; } }; const choose = box.replace;',
        title: 'nested computed generic method'
    },
    { source: 'const choose = (value: boolean): number => value ? 10 : 20;', title: 'typed arrow' },
    {
        source:
            'const box = { replace<Target>(value: Target): number { return value ? 10 : 20; } }; const choose = box.replace;',
        title: 'generic object method'
    },
    {
        source:
            'class Box { replace<Target>(value: Target): number { return value ? 10 : 20; } } const choose = new Box().replace;',
        title: 'generic class method'
    },
    {
        source:
            'const box = { async replace<Target>(value: Target): Promise<number> { return value ? 10 : 20; } }; const choose = box.replace;',
        title: 'async generic object method'
    },
    {
        source:
            'const box = { ["replace"]<Target>(value: Target): number { return value ? 10 : 20; } }; const choose = box.replace;',
        title: 'computed generic object method'
    },
    {
        source:
            'const box = { "replace"<Target>(value: Target): number { return value ? 10 : 20; } }; const choose = box.replace;',
        title: 'quoted generic object method'
    },
    {
        source:
            'const box = { replace: <Target>(value: Target): number => value ? 10 : 20 }; const choose = box.replace;',
        title: 'generic arrow property'
    },
    {
        source:
            'const box = { replace: function<Target>(value: Target): number { return value ? 10 : 20; } }; const choose = box.replace;',
        title: 'generic function property'
    }
];
const scenarios = [
    { calls: 'void choose;\n', counts: [ 0, 0 ], covered: 0, title: 'no calls' },
    { calls: 'choose(true);\nchoose(false);\n', counts: [ 1, 1 ], covered: 2, title: 'both arms' },
    { calls: 'choose(true);\nchoose(true);\nchoose(false);\n', counts: [ 2, 1 ], covered: 2, title: 'unequal counts' },
    { calls: 'choose(true);\n', counts: [ 1, 0 ], covered: 1, title: 'only the consequent' },
    { calls: 'choose(false);\n', counts: [ 0, 1 ], covered: 1, title: 'only the alternate' }
];
type ExpectedBranchReport = {
    readonly file: string;
    readonly counts: readonly number[];
    readonly functionCalls: number;
};

function compareFiles(left: string, right: string): number {
    return left.localeCompare(right);
}

const assertBranchReports = defineCompositeAssertion({
    name: 'branch reports',
    async assert(check, directory: string, expected: readonly ExpectedBranchReport[]) {
        const fileContents = await readFile(path.join(directory, 'coverage-final.json'), 'utf8');
        const json = branchCountsSchema.parse(JSON.parse(fileContents));
        const lcov = await readFile(path.join(directory, 'lcov.info'), 'utf8');
        const records = lcov.split('end_of_record');
        const files = expected.map(function expectedFile(entry) {
            return entry.file;
        });
        return check.group([
            check.deepEqual(Object.keys(json).toSorted(compareFiles), files.toSorted(compareFiles)),
            ...expected.flatMap(function verifyFile(entry) {
                const record = records.find(function describesFile(candidate) {
                    const location = /^SF:(?<sourceFile>.+)$/mu.exec(candidate)?.groups?.sourceFile;
                    return location !== undefined && path.basename(location) === entry.file;
                }) ?? '';
                const fileCheck = check.annotated(entry.file);
                return [
                    fileCheck.deepEqual<unknown, unknown>(json[entry.file]?.b, { 0: entry.counts }),
                    fileCheck.deepEqual(Object.values(json[entry.file]?.f ?? {}), [ entry.functionCalls ]),
                    fileCheck.includes(record, 'DA:2,1\n'),
                    fileCheck.deepEqual(
                        Array.from(record.matchAll(/^BRDA:1,0,[01],(?<count>\d+)$/gmu), function branchCount(match) {
                            return Number(match.groups?.count);
                        }),
                        entry.counts
                    )
                ];
            })
        ]);
    }
});

export const testNode = suite(
    'Coverage branches',
    [ table({
        title: 'maps native TypeScript branches',
        cases: [ '.ts', '.mts', '.cts' ].flatMap(function nativeExtension(extension) {
            return declarations.map(function nativeDeclaration(declaration) {
                return { extension, declaration };
            });
        }),
        caseTitle({ extension, declaration }) {
            return [ extension, declaration.title ].join(', ');
        },
        async test(scope) {
            const { extension, declaration } = scope.parameters;
            const driver = 'collect.mjs';
            const branchSources = scenarios.map(function scenarioSource(scenario) {
                return {
                    file: `${scenario.title.replaceAll(' ', '-')}${extension}`,
                    loaded: false,
                    source: `${declaration.source}\n${scenario.calls}`,
                    counts: scenario.counts,
                    functionCalls: scenario.counts.reduce(function addCalls(total, count) {
                        return total + count;
                    }, 0)
                };
            });
            const driverSource = branchSources
                .map(function importBranch(branch) {
                    const specifier = `./${branch.file}`;
                    return `import ${JSON.stringify(specifier)};`;
                })
                .join('\n');
            const sources = [ ...branchSources, {
                file: driver,
                loaded: false,
                source: driverSource
            } ];
            await withCoverageSources(
                sources,
                async function verifyBranches(fixture) {
                    await collectCoverageScript(fixture, driver);
                    const report = await generateCoverageReports({
                        ...fixture,
                        outputs: [ 'json', 'lcov' ],
                        sourceScope: {
                            exclude: [],
                            excludedFiles: new Set([ path.join(fixture.projectRoot, driver) ]),
                            mode: 'loaded'
                        }
                    });
                    await scope.assert(assertBranchReports, fixture.coverageDirectory, branchSources);
                    scope.assert.deepEqual(report.summary.branches, {
                        covered: scenarios.reduce(function addCovered(total, scenario) {
                            return total + scenario.covered;
                        }, 0),
                        total: scenarios.length * 2
                    });
                    const coveredFunctions = scenarios
                        .filter(function called(scenario) {
                            return scenario.covered > 0;
                        })
                        .length;
                    scope.assert.deepEqual(report.summary.functions, {
                        covered: coveredFunctions,
                        total: scenarios.length
                    });
                }
            );
            return scope.assert.collect();
        }
    }) ]
);
