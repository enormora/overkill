import { suite, test, type TestScope } from '@overkill-dev/test';
import { consumerCaseFiles } from './consumer-fixture.ts';
import { performanceCases, type PerformanceCase } from './performance-cases.ts';

function filesFor(workload: PerformanceCase['workload']): ReadonlyMap<string, string> {
    const spec = performanceCases.find(function usesWorkload(candidate) {
        return candidate.workload === workload;
    });
    if (spec === undefined) {
        throw new Error(`Missing workload ${workload}.`);
    }
    return consumerCaseFiles(spec);
}

export const testNode = suite('performance consumer fixtures', [
    test('generate the declared cases for every workload', function (scope) {
        const generated = performanceCases.map(function countGeneratedCases(spec) {
            const files = Array.from(consumerCaseFiles(spec).values(), function caseCount(source) {
                return Array.from(source.matchAll(/"case \d+"/gu)).length;
            });
            return { workload: spec.id, files };
        });
        const declared = performanceCases.map(function countDeclaredCases(spec) {
            const files = Array.from({ length: spec.files }, function casesPerFile() {
                return spec.suitesPerFile * spec.casesPerSuite;
            });
            return { workload: spec.id, files };
        });
        scope.assert.deepEqual(generated, declared);
        return scope.assert.collect();
    }),
    test('keeps package imports and TypeScript assertions in compiler fixtures', function (scope: TestScope) {
        const files = filesFor('compiler');
        const source = files.get('file-0.mts');
        scope.require.defined(source);
        scope.assert.deepEqual(
            source.split('\n').map(function withoutIndentation(line) {
                return line.trim();
            }),
            [
                "import { suite } from '@overkill-dev/test';",
                "import { createTestCase, type TestScope } from '@overkill-dev/engine';",
                "import { types } from '@overkill-dev/type-test';",
                "export const testNode = suite('file 0', [suite('suite 0', [createTestCase({",
                'title: "case 0", annotations: {}, controls: {}, definitionLocations: [ { kind: \'unknown\' } ],',
                'body(scope: TestScope) { scope.assert(types.of<number>().equal<number>()); return scope.assert.collect(); }',
                '})])]);'
            ]
        );
        return scope.assert.collect();
    }),
    test('uses only the harness imports in the recursive fixture', function (scope: TestScope) {
        const source = filesFor('recursive-find').get('find.mts');
        scope.require.defined(source);
        const imports = source.split('\n').filter(function isImport(line) {
            return line.startsWith('import ');
        });
        scope.assert.deepEqual(imports, [
            "import { test } from '@overkill-dev/test';",
            "import { types } from '@overkill-dev/type-test';"
        ]);
        return scope.assert.collect();
    }),
    test('generates both recursive assertions for the suite workload', function (scope: TestScope) {
        const source = filesFor('recursive-find-suite').get('find.mts');
        scope.require.defined(source);
        const assertions = source.split('\n').filter(function isTypeAssertion(line) {
            return line.startsWith('scope.assert(');
        });
        scope.assert.deepEqual(assertions, [
            "scope.assert(types.of(root.find({ value: { name: 'leaf' } })).equal<Tree<ExpectedValue, null> | undefined>());",
            'scope.assert(types.of(root.children).assignableTo<readonly Tree<ExpectedValue>[]>());'
        ]);
        return scope.assert.collect();
    }),
    test('put one failed assertion in the first reporter fixture file', function (scope) {
        const failingFiles = Array.from(filesFor('report-line-failure')).filter(function containsFailure([ , source ]) {
            return source.includes('scope.assert.deepEqual(');
        });
        const locations = failingFiles.map(function countFailures([ name, source ]) {
            return { name, failures: Array.from(source.matchAll(/scope\.assert\.deepEqual\(/gu)).length };
        });
        scope.assert.deepEqual(locations, [ { name: 'file-0.mjs', failures: 1 } ]);
        return scope.assert.collect();
    })
]);
