import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import type { CaseId } from '../engine/engine.entry-point.ts';
import {
    type equals,
    type parseRunFilterExpression,
    type contains,
    type glob,
    type workload,
    type RunFilter,
    type RunSelection,
    type RunStringFilterField,
    all,
    tag,
    not,
    any,
    file,
    title,
    owner,
    suite as filtersSuite,
    params,
    caseId,
    runtime as filtersRuntime,
    runtimeVariant,
    runtimeDimension,
    runtimeScenario
} from './filters.entry-point.ts';

type FilterPackageValueExport = keyof {
    readonly all: true;
    readonly any: true;
    readonly caseId: true;
    readonly contains: true;
    readonly equals: true;
    readonly file: true;
    readonly glob: true;
    readonly not: true;
    readonly owner: true;
    readonly params: true;
    readonly parseRunFilterExpression: true;
    readonly runtime: true;
    readonly runtimeDimension: true;
    readonly runtimeScenario: true;
    readonly runtimeVariant: true;
    readonly suite: true;
    readonly tag: true;
    readonly title: true;
    readonly workload: true;
};

declare const equalsUnderTest: typeof equals;

export const testNode = suite('Typed test selection filters', [
    test('exposes the typed filter helper surface without test-family matching', function (scope) {
        scope.assert(
            types.equal<IsEqual<keyof typeof import('./filters.entry-point.ts'), FilterPackageValueExport>, true>()
        );
        scope.assert(
            types.equal<RunStringFilterField, 'file' | 'owner' | 'params' | 'suite' | 'tag' | 'title' | 'workload'>()
        );
        return scope.assert.collect();
    }),
    test('creates typed filter trees for run selections', function (scope) {
        const id: CaseId = {
            file: 'source/users.test.ts',
            params: null,
            suite: [ 'users' ],
            title: 'creates a user'
        };
        const filter = all([
            tag('fast'),
            not(tag('flaky')),
            any([ file('source/**'), title('user') ]),
            owner('@users'),
            filtersSuite('users'),
            params('primary'),
            caseId(id),
            filtersRuntime('browser'),
            runtimeVariant('browser', 'chromium'),
            runtimeDimension('browser', 'engine', 'chromium'),
            runtimeScenario('api', 'api', 'payments-500')
        ]);

        scope.assert(types.equal<IsAssignable<typeof filter, RunFilter>, true>());
        scope.assert(types.equal<
            IsAssignable<{
                readonly filter: RunFilter;
                readonly kind: 'filter';
            }, RunSelection>,
            true
        >());
        return scope.assert.collect();
    }),
    test('exposes composite helper signatures', function (scope) {
        scope.assert(
            types.equal<
                IsEqual<typeof all, (filters: readonly [RunFilter, ...(readonly RunFilter[])]) => RunFilter>,
                true
            >()
        );
        scope.assert(
            types.equal<
                IsEqual<typeof any, (filters: readonly [RunFilter, ...(readonly RunFilter[])]) => RunFilter>,
                true
            >()
        );
        scope.assert(types.equal<IsEqual<typeof not, (filter: RunFilter) => RunFilter>, true>());
        scope.assert(types.equal<IsEqual<typeof caseId, (id: CaseId) => RunFilter>, true>());
        scope.assert(
            types.equal<IsEqual<typeof parseRunFilterExpression, (expression: string) => RunFilter>, true>()
        );
        scope.assert(types.equal<IsEqual<typeof filtersRuntime, (name: string) => RunFilter>, true>());
        scope.assert(
            types.equal<IsEqual<typeof runtimeVariant, (name: string, variantId: string) => RunFilter>, true>()
        );
        scope.assert(types.equal<
            IsEqual<
                typeof runtimeDimension,
                (name: string, dimensionName: string, value: string) => RunFilter
            >,
            true
        >());
        scope.assert(types.equal<
            IsEqual<
                typeof runtimeScenario,
                (runtime: string, scenario: string, value: string) => RunFilter
            >,
            true
        >());
        return scope.assert.collect();
    }),
    test('exposes generic string helper signatures', function (scope) {
        scope.assert(
            types.equal<
                IsEqual<typeof equals, (field: RunStringFilterField, value: string) => RunFilter>,
                true
            >()
        );
        scope.assert(
            types.equal<
                IsEqual<typeof contains, (field: RunStringFilterField, value: string) => RunFilter>,
                true
            >()
        );
        scope.assert(
            types.equal<
                IsEqual<typeof glob, (field: RunStringFilterField, pattern: string) => RunFilter>,
                true
            >()
        );
        return scope.assert.collect();
    }),
    test('exposes field helper signatures', function (scope) {
        scope.assert(types.equal<IsEqual<typeof file, (pattern: string) => RunFilter>, true>());
        scope.assert(types.equal<IsEqual<typeof owner, (value: string) => RunFilter>, true>());
        scope.assert(types.equal<IsEqual<typeof params, (value: string) => RunFilter>, true>());
        scope.assert(types.equal<IsEqual<typeof filtersSuite, (value: string) => RunFilter>, true>());
        scope.assert(types.equal<IsEqual<typeof tag, (value: string) => RunFilter>, true>());
        scope.assert(types.equal<IsEqual<typeof title, (value: string) => RunFilter>, true>());
        scope.assert(types.equal<IsEqual<typeof workload, (value: string) => RunFilter>, true>());
        return scope.assert.collect();
    }),
    test('keeps invalid fields and stability markers out of helper calls', function (scope) {
        scope.assert(types.equal<IsAssignable<'kind', RunStringFilterField>, false>());
        scope.assert(types.equal<IsAssignable<'runtime', RunStringFilterField>, false>());
        scope.assert(types.equal<IsAssignable<'stability', RunStringFilterField>, false>());
        scope.assert(types.lacksKey<typeof import('./filters.entry-point.ts'), 'kind'>());
        scope.assert(types.lacksKey<typeof import('./filters.entry-point.ts'), 'stability'>());
        scope.assert(types.rejectsCall('argument-type'), function () {
            return equalsUnderTest('kind', 'microtest');
        });
        return scope.assert.collect();
    })
]);
