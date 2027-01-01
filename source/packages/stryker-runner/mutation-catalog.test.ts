import { resolve } from 'node:path';
import { suite, test } from '@overkill-dev/test';

import { collectedMutationPlan } from '../../test-support/mutation-plan-fixture.ts';
import { workIdentityKey, type WorkId, type CollectedRunPlan } from '../run/run.entry-point.ts';
import {
    canonicalWork,
    eligibleMutationCatalog,
    exactMutationSelection,
    mutationCatalogSchema,
    mutationTestFiles,
    projectFile
} from './mutation-catalog.ts';

const root = resolve('/sandbox');
const work: WorkId = {
    familyVariant: null,
    case: { file: 'tests/a.ts', suite: [ 'suite' ], title: 'case', params: null },
    runtimes: [],
    workload: null
};

export const testNode = suite('mutation catalog contract', [
    test('rejects duplicate, missing, and empty exact selections', function (scope) {
        const plan = collectedMutationPlan([ work ]);
        const id = workIdentityKey(work);
        for (const ids of [ [], [ 'unknown' ], [ id, 'unknown' ], [ id, id ] ]) {
            scope.assert.throws(function invalidSelection() {
                exactMutationSelection(eligibleMutationCatalog(root, plan, null).workById, ids);
            }, { name: 'Error' });
        }
        return scope.assert.collect();
    }),
    test('rejects catalog identities that disagree with their structural work', function (scope) {
        const { catalog } = eligibleMutationCatalog(root, collectedMutationPlan([ work ]), null);
        scope.assert.equal(
            mutationCatalogSchema
                .safeParse(catalog.map(function mismatchedIdentity(entry) {
                    return { ...entry, id: 'other' };
                }))
                .success,
            false
        );
        scope.assert.equal(mutationCatalogSchema.safeParse([ ...catalog, ...catalog ]).success, false);
        return scope.assert.collect();
    }),
    test('retains canonical file eligibility independently of catalog contents', function (scope) {
        scope.assert.equal(mutationTestFiles(root, null), null);
        const files = mutationTestFiles(root, [ './empty.ts', 'tests/../empty.ts', 'case.ts' ]);
        if (files === null) {
            throw new Error('Missing explicit file restriction.');
        }
        scope.assert.deepEqual(files, [
            'case.ts',
            'empty.ts'
        ]);
        return scope.assert.collect();
    }),
    test('canonicalizes origin aliases independently of the sandbox location', function (scope) {
        for (const sandbox of [ root, resolve('/replacement') ]) {
            for (
                const file of [
                    'tests/a.ts',
                    './tests/a.ts',
                    'tests//a.ts',
                    'tests/nested/../a.ts',
                    String.raw`tests\nested\..\a.ts`,
                    resolve(sandbox, 'tests/a.ts')
                ]
            ) {
                const plan = collectedMutationPlan([ { ...work, case: { ...work.case, file } } ]);
                const { catalog } = eligibleMutationCatalog(sandbox, plan, [ './tests/nested/../a.ts' ]);
                scope.assert.equal(projectFile(sandbox, file), 'tests/a.ts');
                scope.assert.deepEqual(
                    catalog.map(function identity(entry) {
                        return entry.id;
                    }),
                    [ '["tests/a.ts",["suite"],"case",null]' ]
                );
            }
        }
        return scope.assert.collect();
    }),
    test('rejects origins outside the sandbox and origins naming its root', function (scope) {
        for (
            const file of [
                '../outside.ts',
                'tests/../../outside.ts',
                String.raw`tests\..\..\outside.ts`,
                resolve(root, '../sandbox-other/a.ts')
            ]
        ) {
            scope.assert.throws(function rejectEscapingOrigin() {
                projectFile(root, file);
            }, { message: 'Test identity escapes the mutation sandbox.' });
        }
        for (const file of [ '', '.', 'tests/..', root ]) {
            scope.assert.throws(function rejectSandboxRoot() {
                projectFile(root, file);
            }, { message: 'Test identity must name a file inside the mutation sandbox.' });
        }
        return scope.assert.collect();
    }),
    test('distinguishes structural paths and parameter keys with identical rendered names', function (scope) {
        const cases = [
            { ...work, case: { ...work.case, suite: [ 'outer > inner' ] } },
            { ...work, case: { ...work.case, suite: [ 'outer', 'inner' ] } }
        ];
        const { catalog } = eligibleMutationCatalog(root, collectedMutationPlan(cases), null);
        const identities = new Set(catalog.map(function identity(entry) {
            return entry.id;
        }));
        scope.assert.equal(identities.size, 2);
        const parameterized = [ null, '', '"one"', '"two"' ].map(function parameterKey(params) {
            const plan = collectedMutationPlan([ { ...work, case: { ...work.case, params } } ]);
            return eligibleMutationCatalog(root, plan, null).catalog[0]?.id;
        });
        const parameterIdentities = new Set(parameterized);
        scope.assert.equal(parameterIdentities.size, 4);
        scope.assert.deepEqual(canonicalWork(root, { ...work, case: { ...work.case, file: null } }), {
            ...work,
            case: { ...work.case, file: null }
        });
        return scope.assert.collect();
    }),
    test('retains runtime variants and selects the original work after origin normalization', function (scope) {
        const variants = [ 'first', 'second' ].map(function runtimeVariant(variantId): WorkId {
            return {
                ...work,
                case: { ...work.case, file: './tests/a.ts' },
                runtimes: [ {
                    name: 'node',
                    variantId,
                    bodyTarget: null,
                    dimensions: { node: '26', module: 'esm' },
                    scenarios: {}
                } ]
            };
        });
        const plan = collectedMutationPlan(variants);
        const { catalog, workById } = eligibleMutationCatalog(root, plan, null);
        scope.assert.equal(catalog.length, 2);
        scope.assert.notEqual(catalog[0]?.id, catalog[1]?.id);
        const selections = variants.map(function selectVariant(variant) {
            return exactMutationSelection(workById, [ workIdentityKey(canonicalWork(root, variant)) ]);
        });
        scope.assert.deepEqual<unknown, unknown>(
            selections,
            variants.map(function expectedSelection(variant) {
                return { kind: 'filter', filter: { kind: 'any', filters: [ { kind: 'work-id', id: variant } ] } };
            })
        );
        return scope.assert.collect();
    }),
    test('ignores runtime record insertion order', function (scope) {
        const first: WorkId = {
            ...work,
            runtimes: [ {
                name: 'node',
                variantId: null,
                bodyTarget: null,
                dimensions: { node: '26', module: 'esm' },
                scenarios: { api: 'default', database: 'empty' }
            } ]
        };
        const reordered = {
            ...first,
            runtimes: first.runtimes.map(function reorderedRecords(runtime) {
                return {
                    ...runtime,
                    dimensions: { module: 'esm', node: '26' },
                    scenarios: { database: 'empty', api: 'default' }
                };
            })
        };
        scope.assert.deepEqual(
            eligibleMutationCatalog(root, collectedMutationPlan([ reordered ]), null).catalog,
            eligibleMutationCatalog(root, collectedMutationPlan([ first ]), null).catalog
        );
        return scope.assert.collect();
    }),
    test('ignores source positions while rejecting duplicate canonical work', function (scope) {
        const plan = collectedMutationPlan([ work ]);
        const moved: CollectedRunPlan = {
            ...plan,
            files: plan.files.map(function movedFile(file) {
                return {
                    ...file,
                    cases: file.cases.map(function movedCase(testCase) {
                        return {
                            ...testCase,
                            definitionLocations: [ {
                                kind: 'known' as const,
                                file: 'tests/a.ts',
                                line: 200,
                                column: 30
                            } ],
                            suitePath: testCase.suitePath.map(function movedSuite(entry) {
                                return {
                                    ...entry,
                                    definitionLocations: [ {
                                        kind: 'known' as const,
                                        file: 'tests/a.ts',
                                        line: 100,
                                        column: 20
                                    } ] as const
                                };
                            })
                        };
                    })
                };
            })
        };
        scope.assert.deepEqual(
            eligibleMutationCatalog(root, moved, null).catalog,
            eligibleMutationCatalog(root, plan, null).catalog
        );
        scope.assert.throws(function rejectCanonicalDuplicate() {
            eligibleMutationCatalog(
                root,
                collectedMutationPlan([ work, { ...work, case: { ...work.case, file: './tests/a.ts' } } ]),
                null
            );
        }, { message: 'Mutation catalog must contain unique eligible tests.' });
        return scope.assert.collect();
    })
]);
