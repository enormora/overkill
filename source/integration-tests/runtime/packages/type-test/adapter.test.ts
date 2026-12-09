import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { table, suite, test } from '@overkill-dev/test';

import {
    type NativeProjectResult,
    nativeTypeAssertionModulePath,
    runNativeProject,
    recheckNativeProject,
    runMatrixTypeProject,
    runPrefixedTypeProject,
    runChangedTypeProject,
    runCompiledTypeProject,
    runTypeProjectCheckingUnusedImports
} from '../../../../test-support/native-type-project.ts';

import {
    basicCaseNodes,
    basicCases,
    authoredAndSharedCases,
    rejectedAssertions,
    repeatedChecks
} from '../../support/type-adapter-case-sources.ts';

const selectedSite = defineCompositeAssertion({
    name: 'compiler evidence retains selected case ownership',
    assert(check, result: NativeProjectResult, titles: readonly string[]) {
        const facts = result.checkerFacts;
        const evidence = facts?.compilers[0]?.evidence ?? [];
        const site = evidence[0];
        if (facts === null || site === undefined) {
            throw new Error('Expected checked assertion evidence.');
        }
        return check.group([
            check.deepEqual(
                facts.identities.map(function title(id) {
                    return id.case.title;
                }),
                titles
            ),
            check.equal(evidence.length, 1),
            check.deepEqual(
                site.owners.map(function title(owner) {
                    return owner.case.title;
                }),
                titles
            ),
            check.true(site.path.endsWith('/cases.tsx')),
            check.equal(site.column, 5)
        ]);
    }
});

const rejectsEditedDependency = defineCompositeAssertion({
    name: 'rejects a dependency edit during execution and when rerun',
    assert(check, drift: NativeProjectResult, rerun: NativeProjectResult) {
        return check.group([
            check.equal(drift.status, 'failed'),
            check.equal(drift.phase, 'execute'),
            check.equal(drift.summary.passed, 0),
            check.includes(drift.errors.join('\n'), 'changed after collection'),
            check.includes(rerun.errors.join('\n'), 'TS2322')
        ]);
    }
});

const rejectsOwnedAssertions = defineCompositeAssertion({
    name: 'rejected assertions retain case ownership',
    assert(check, result: NativeProjectResult) {
        const expected = [
            [ 'detached', 'Detached assertion methods' ],
            [ 'forwarded scope', 'Scope forwarding' ],
            [ 'mixed', 'Unsupported runtime operation' ],
            [ 'mutated', 'may be mutated' ],
            [ 'other', 'escape static source ownership' ],
            [ 'overridden', 'potentially overriding' ],
            [ 'reassigned', 'cannot be reassigned' ],
            [ 'row', 'escape static source ownership' ]
        ] as const;
        const completions = result.completions.toSorted(function byTitle(left, right) {
            return left.title.localeCompare(right.title);
        });
        const issues = Map.groupBy(result.checkerFacts?.compilers[0]?.issues ?? [], function caseTitle(issue) {
            return issue.owner.case.title;
        });
        const reported = result.errors.flatMap(function reasons(error) {
            return error.split('; ');
        });
        const ownership = expected.flatMap(function checkCase([ title, reason ]) {
            const diagnostic = reported.find(function belongsToCase(message) {
                return message.includes(`${title}: `);
            });
            const ownedIssues = issues.get(title) ?? [];
            return [
                check.annotated(title).includes(diagnostic ?? '', reason),
                check.annotated(`${title}: ${reason}`).true(
                    ownedIssues.some(function reportsReason(issue) {
                        return issue.reason.includes(reason);
                    })
                )
            ];
        });
        return check.group([
            check.equal(result.status, 'failed'),
            check.equal(result.summary.passed, 0),
            check.equal(result.summary.failed, 1),
            check.equal(result.summary.inconclusive, expected.length),
            check.deepEqual(
                completions,
                [
                    ...expected.map(function rejectedCase([ title ]) {
                        return { title, verdict: 'inconclusive' };
                    }),
                    { title: 'mixed verdict', verdict: 'fail' }
                ]
                    .toSorted(function byTitle(left, right) {
                        return left.title.localeCompare(right.title);
                    })
            ),
            check.includes(result.diagnostics.join('\n'), 'notEqual'),
            check.false(reported.some(function isFalseRelationError(message) {
                return message.includes('mixed verdict: ');
            })),
            check.partialDeepEqual<unknown, unknown>(issues.get('mixed verdict'), [ {
                location: { kind: 'known' },
                reason: 'Unsupported runtime operation in a checker-backed body: scope.assert.true'
            } ]),
            ...ownership
        ]);
    }
});

function assertionSiteOwners(result: NativeProjectResult): readonly (readonly string[])[] {
    const evidence = result.checkerFacts?.compilers[0]?.evidence ?? [];
    return evidence.map(function caseOwners(site) {
        return site.owners.map(function ownerTitle(owner) {
            return owner.case.title;
        });
    });
}

const retainsNativeCaseOutcomes = defineCompositeAssertion({
    name: 'engine roots retain case verdicts, diagnostics, and evidence owners',
    assert(check, result: NativeProjectResult) {
        return check.group([
            check.deepEqual(result.errors, []),
            check.deepEqual(result.summary, { passed: 2, failed: 3, skipped: 1, inconclusive: 0 }),
            check.equal(result.status, 'failed'),
            check.equal(result.bodyCalls, 0),
            check.equal(result.artifactCount, 1),
            check.includes(result.diagnostics.join('\n'), 'Wrong inferred type'),
            check.equal(result.diagnostics.at(-1), 'test-contract'),
            check.deepEqual(result.completions, [
                { title: 'pass', verdict: 'pass' },
                { title: 'fail', verdict: 'fail' },
                { title: 'first', verdict: 'pass' },
                { title: 'second', verdict: 'fail' },
                { title: 'empty', verdict: 'fail' },
                { title: 'skip', verdict: 'skip' }
            ]),
            check.deepEqual(assertionSiteOwners(result), [ [ 'pass' ], [ 'fail' ], [ 'first' ], [ 'second' ] ]),
            check.true(result.compilerVersions.every(function concrete(version) {
                return /^\d+\.\d+\.\d+/u.test(version);
            }))
        ]);
    }
});

export const testNode = suite('native type-test adapter', [
    test('checks original assertion sources behind compiled callbacks', async function (scope) {
        const result = await runCompiledTypeProject(scope.cleanup, basicCases, null);
        scope.assert.equal(result.summary.passed, 1, { message: result.errors.join('\n') });
        scope.assert.equal(result.summary.failed, 1);
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    }),
    test('deduplicates installed selections without duplicating logical cases', async function (scope) {
        const result = await runMatrixTypeProject(scope.cleanup, basicCases);
        scope.assert.equal(result.summary.passed, 1, { message: result.errors.join('\n') });
        scope.assert.equal(result.summary.failed, 1);
        scope.assert.equal(result.logicalCaseCount, 2);
        scope.assert.deepEqual(
            Array.from(new Set(result.compilerVersions)).toSorted(function (left, right) {
                return left.localeCompare(right);
            }),
            [ '7.1.0-beta' ]
        );
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    }),
    test('preserves hashbangs and leading compiler directives', async function (scope) {
        const definitions = `const nodes=[...${basicCaseNodes},
engine.createTestCase({...metadata,title:'directive',body(scope){
    bodyCalls++;
    scope.assert(types.of<PrefixProbe>().equal<'preserved'>());
    return scope.assert.collect();
}})];`;
        const result = await runPrefixedTypeProject(scope.cleanup, definitions, {
            packageName: 'overkill-prefix-probe',
            declaration: 'type PrefixProbe = "preserved";'
        });
        scope.assert.deepEqual(result.errors, []);
        scope.assert.deepEqual(result.completions, [
            { title: 'pass', verdict: 'pass' },
            { title: 'fail', verdict: 'fail' },
            { title: 'directive', verdict: 'pass' }
        ]);
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    }),
    test(
        'preserves imports used only by type assertions with unused checks enabled',
        async function (scope) {
            const definitions = `import {types as onlyInline} from ${JSON.stringify(nativeTypeAssertionModulePath)};
        void [types,suite,table,defineMacro,defineParameterizedTestBody,
            defineResource,withResource,family,prepareCompilerPlan,metadata];
        const nodes=[test('unused imports',scope=>{
            scope.assert(onlyInline.of<string>().equal<string>());return scope.assert.collect();
})];`;
            const result = await runTypeProjectCheckingUnusedImports(scope.cleanup, definitions);
            scope.assert.equal(result.status, 'passed', {
                message: [ ...result.errors, ...result.diagnostics ].join('\n')
            });
            scope.assert.equal(result.summary.passed, 1);
            return scope.assert.collect();
        }
    ),
    test('attributes rejected syntax, overwritten callbacks, and false relations to each case', async function (scope) {
        const result = await runNativeProject(scope.cleanup, rejectedAssertions, null);
        scope.assert(rejectsOwnedAssertions, result);
        return scope.assert.collect();
    }),
    test('preserves native errors in expression operands', async function (scope) {
        const definitions = `const nodes=[test('expression error',scope=>{
            const value={present:1};
            const missing = value.missing;
            scope.assert(types.of(missing).equal<number>());
            return scope.assert.collect();
        })];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(result.summary.passed, 0);
        scope.assert.includes([ ...result.errors, ...result.diagnostics ].join('\n'), 'missing');
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    }),
    test('checks engine roots and table rows while retaining skips and rejecting empty bodies', async function (scope) {
        const definitions = `const nodes=[...${basicCaseNodes},
    engine.createTable({...metadata,title:'low rows',cases:[
        {...metadata,title:'first',parameters:1,body(scope){
            scope.assert(types.of<string>().equal<string>());return scope.assert.collect();
        }},
        {...metadata,title:'second',parameters:2,body(scope){
            scope.assert(types.of<string>().equal<number>());return scope.assert.collect();
        }}
    ]}),
    engine.createSkippedTestCase({...metadata,title:'skip',reason:'deliberate'}),
    test('empty',scope=>scope.assert.collect())
];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert(retainsNativeCaseOutcomes, result);
        return scope.assert.collect();
    }),
    test('reports selected compiled rows in request order with one shared site', async function (scope) {
        const definitions = `const nodes=[
test('excluded',scope=>{scope.assert(types.of<string>().equal<number>());return scope.assert.collect();}),
table({title:'rows',cases:['first','second'] as const,caseTitle:String,test:scope=>{
    scope.assert(types.of(scope.parameters).equal<'first'|'second'>());return scope.assert.collect();
}})];`;
        const titles = [ 'second', 'first' ];
        const result = await runCompiledTypeProject(scope.cleanup, definitions, titles);
        scope.assert.equal(result.status, 'passed', { message: result.errors.join('\n') });
        scope.assert.deepEqual(result.titles, titles);
        scope.assert.true(result.durations.every(function measured(duration) {
            return duration > 0;
        }));
        scope.assert.equal(result.durations[0], result.durations[1]);
        scope.assert.deepEqual(
            result.completions.map(function (completion) {
                return completion.title;
            }),
            titles
        );
        scope.assert(selectedSite, result, titles);
        return scope.assert.collect();
    }),
    test('reports diagnostics in unselected code as project errors for selected empty bodies', async function (scope) {
        const definitions = `const nodes=[
test('empty',scope=>scope.assert.collect()),
test('excluded',scope=>{
    // @ts-expect-error
    scope.assert(types.of<string>().equal<string>());return scope.assert.collect();
})];`;
        const result = await runNativeProject(scope.cleanup, definitions, [ 'empty' ]);
        scope.assert.deepEqual(result.completions, [ { title: 'empty', verdict: 'inconclusive' } ]);
        scope.assert.equal(result.summary.failed, 0);
        scope.assert.includes(result.errors.join('\n'), 'TS2578');
        scope.assert.deepEqual(result.diagnostics, []);
        scope.assert.equal(result.checkerFacts?.compilers[0]?.evidence, undefined);
        return scope.assert.collect();
    }),
    test('reuses unchanged compiler evidence and rechecks an edited dependency', async function (scope) {
        const [ initial, repeat, drift, changed ] = await recheckNativeProject(scope.cleanup, repeatedChecks);
        scope.assert.equal(initial.status, 'passed', { message: initial.errors.join('\n') });
        scope.assert.equal(repeat.status, 'passed', { message: repeat.errors.join('\n') });
        scope.assert.true(initial.events.includes('project-diagnostics'));
        scope.assert.equal(repeat.events.includes('project-diagnostics'), !Object.hasOwn(process, 'getuid'));
        scope.assert.deepEqual<unknown, unknown>(repeat.checkerFacts, initial.checkerFacts);
        if (Object.hasOwn(process, 'getuid')) {
            scope.assert.deepEqual(repeat.durations, [ 0 ]);
        }
        scope.assert(rejectsEditedDependency, drift, changed);
        return scope.assert.collect();
    }),
    test('excludes unselected failing bodies', async function (scope) {
        const result = await runNativeProject(scope.cleanup, basicCases, [ 'pass' ]);
        scope.assert.equal(result.status, 'passed');
        scope.assert.deepEqual(result.titles, [ 'pass' ]);
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    }),
    test('checks authored bindings and keeps shared table, macro, and imported evidence', async function (scope) {
        const result = await runNativeProject(scope.cleanup, authoredAndSharedCases, null);
        scope.assert.equal(result.status, 'passed', {
            message: [ ...result.errors, ...result.diagnostics ].join('\n')
        });
        scope.assert.equal(result.summary.passed, 10);
        scope.assert.equal(result.bodyCalls, 0);
        scope.assert.deepEqual(result.completions, [
            { title: 'generic', verdict: 'pass' },
            { title: 'macro', verdict: 'pass' },
            { title: 'parameterized', verdict: 'pass' },
            { title: 'imported', verdict: 'pass' },
            { title: 'case 1', verdict: 'pass' },
            { title: 'case 2', verdict: 'pass' },
            { title: 'bindings', verdict: 'pass' },
            { title: 'transparent', verdict: 'pass' },
            { title: 'named', verdict: 'pass' },
            { title: 'shadowed', verdict: 'pass' }
        ]);
        const evidence = result.checkerFacts?.compilers[0]?.evidence ?? [];
        scope.assert.deepEqual(assertionSiteOwners(result), [
            [ 'generic' ],
            [ 'macro' ],
            [ 'parameterized' ],
            [ 'imported' ],
            [ 'case 1', 'case 2' ],
            [ 'bindings' ],
            [ 'bindings' ],
            [ 'bindings' ],
            [ 'transparent' ],
            [ 'named' ],
            [ 'shadowed' ]
        ]);
        const imported = evidence
            .filter(function importedSite(site) {
                return site.path.endsWith('/dependency.ts');
            })
            .map(function location({ line, column, owners }) {
                return {
                    line,
                    column,
                    titles: owners.map(function (owner) {
                        return owner.case.title;
                    })
                };
            });
        scope.assert.deepEqual(imported, [ { line: 7, column: 5, titles: [ 'imported' ] } ]);
        return scope.assert.collect();
    }),
    test('rejects runtime case controls for static execution', async function (scope) {
        const definitions = `const nodes=[test({title:'controlled',controls:{timeoutMilliseconds:1},body:scope=>{
    scope.assert(types.of<string>().equal<string>());return scope.assert.collect();
}})];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(result.summary.passed, 0);
        scope.assert.equal(result.phase, 'prepare');
        scope.assert.deepEqual(result.events, []);
        scope.assert.includes(result.errors.join('\n'), 'runtime execution controls');
        return scope.assert.collect();
    }),
    table({
        title: 'rejects changes after collection',
        cases: [ 'source', 'config' ] as const,
        caseTitle(change) {
            return change;
        },
        async test(scope) {
            const change = scope.parameters;

            const result = await runChangedTypeProject(scope.cleanup, basicCases, change);
            scope.assert.equal(result.status, 'failed');
            scope.assert.equal(result.summary.passed, 0);
            scope.assert.includes(result.errors.join('\n'), 'changed after collection');
            return scope.assert.collect();
        }
    }),
    test('rejects runtime resources before static checking', async function (scope) {
        const definitions = `const resource=defineResource({name:'never',scope:'per-case',requirements:[],
    acquire():{value:number}{throw new Error('Do not acquire');},dispose:null});
const nodes=[test('wrapped',withResource(resource,scope=>{
    bodyCalls++;scope.assert(types.of(scope.resources.never.value).equal<number>());return scope.assert.collect();
}))];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.equal(result.status, 'failed');
        scope.assert.includes(result.errors.join('\n'), 'does not support resources');
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    }),
    test('rejects compiler identities inconsistent with frozen inputs', async function (scope) {
        const result = await runChangedTypeProject(scope.cleanup, basicCases, 'identity');
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(result.summary.passed, 0);
        scope.assert.includes(result.errors.join('\n'), 'Family selection contains an unknown or duplicate work ID.');
        return scope.assert.collect();
    })
]);
