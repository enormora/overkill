import { resolve } from 'node:path';
import { suite, test } from '@overkill-dev/test';
import { observationPlan } from '../../test-support/observation-lifetime.ts';
import type { TestPlan } from '../engine/engine.entry-point.ts';
import { discoveredModulePaths, isDiagnosticInScope, resolveDiagnosticScope } from './diagnostic-scope.ts';

const included = resolve('included.mts');
const shared = resolve('shared.mts');
const excluded = resolve('excluded.mts');

function fileBackedCase(entry: TestPlan['cases'][number], file: string, title: string): TestPlan['cases'][number] {
    const id = { ...entry.id, file, title };
    return { ...entry, id, workId: { ...entry.workId, case: id } };
}

export const testNode = suite('type-test diagnostic scope', [
    test('resolves distinct modules from discovery after case selection', function (scope) {
        const plan = observationPlan();
        const [ body ] = plan.cases;
        const selected = fileBackedCase(body, 'shared.mts', 'selected');
        const unselected = fileBackedCase(body, 'included.mts', 'unselected');
        const sibling = fileBackedCase(body, 'included.mts', 'sibling');
        scope.assert.deepEqual(
            discoveredModulePaths({
                ...plan,
                cases: [ selected ],
                discoveredCases: [ selected, unselected, sibling ]
            }, process.cwd()) ?? [],
            [ included, shared ]
        );
        scope.assert.null(discoveredModulePaths(plan, process.cwd()));
        return scope.assert.collect();
    }),
    test('admits whole discovered files and distinct shared callback ranges', function (scope) {
        const first = { start: 5, end: 9 };
        const second = { start: 5, end: 10 };
        const third = { start: 15, end: 25 };
        const admission = resolveDiagnosticScope(
            [ included, excluded, shared ],
            [ included ],
            [
                { path: included, range: first },
                { path: shared, range: third },
                { path: shared, range: second },
                { path: shared, range: first },
                { path: shared, range: first }
            ]
        );
        scope.assert.deepEqual(Array.from(admission ?? []), [
            [ included, null ],
            [ shared, [ first, second, third ] ]
        ]);
        scope.assert.deepEqual(
            [
                isDiagnosticInScope(admission, included, 100),
                isDiagnosticInScope(admission, shared, 5),
                isDiagnosticInScope(admission, shared, 24),
                isDiagnosticInScope(admission, shared, 10),
                isDiagnosticInScope(admission, shared, 25),
                isDiagnosticInScope(admission, excluded, 5),
                isDiagnosticInScope(admission, undefined, 0)
            ],
            [ true, true, true, false, false, false, true ]
        );
        return scope.assert.collect();
    }),
    test('distinguishes an empty file scope from whole-project validation', function (scope) {
        const paths = [ included, excluded ];
        const subset = resolveDiagnosticScope(paths, [], []);
        const project = resolveDiagnosticScope(paths, null, []);
        scope.assert.false(isDiagnosticInScope(subset, excluded, 0));
        scope.assert.true(isDiagnosticInScope(subset, undefined, 0));
        scope.assert.null(project);
        scope.assert.true(isDiagnosticInScope(project, excluded, 0));
        return scope.assert.collect();
    })
]);
