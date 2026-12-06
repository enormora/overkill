import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';
import type { EngineCaseBody } from '../../test-support/create-test-engine.ts';

import { defineMacro, suite as subjectAuthoringSuite } from '../test/test.entry-point.ts';
import {
    createRoot,
    createTestPlan,
    execute,
    captureSourceLocation,
    resolveSourceLocation,
    type RunResult,
    type SourceLocation,
    type TestPlan
} from '../engine/engine.entry-point.ts';

import {
    benchmark,
    workload,
    wallClockMeasurement,
    defineMacro as benchDefineMacro,
    type TestCase,
    test as benchTest
} from './bench.entry-point.ts';

type FailingBodyAssertions = { readonly assert: Pick<TestScope['assert'], 'collect' | 'equal'>; };

function failingBody(
    scope: FailingBodyAssertions
): ReturnType<EngineCaseBody> {
    scope.assert.equal('actual', 'expected');
    return scope.assert.collect();
}

type LocatedMacroPlan = {
    readonly applicationLocation: SourceLocation;
    readonly plan: TestPlan;
};

function createNestedMacroPlan(): LocatedMacroPlan {
    const inner = defineMacro(function failingBenchCase() {
        return benchmark('fails', {
            kind: 'runtime',
            workloads: [ workload('one', {}) ],
            measurement: wallClockMeasurement(),
            measure({ sample }) {
                sample.measure(function () {
                    return 2;
                });
                return { value: 2 };
            },
            diagnosticMetrics: [],
            budgets: { one: { value: { maximum: 1 } } }
        });
    });
    const outer = benchDefineMacro(function nestedOrdinarySuite() {
        return subjectAuthoringSuite('nested', [ inner() ]);
    });
    const callSite = captureSourceLocation();
    const subtree = outer();

    return {
        applicationLocation: resolveSourceLocation(callSite),
        plan: createTestPlan(createRoot({
            annotations: {},
            children: [ subtree ],
            controls: {},
            title: 'root'
        }))
    };
}

const assertMacroApplication = defineCompositeAssertion({
    name: 'macro application',
    assert(check, actual: SourceLocation, expected: SourceLocation) {
        return check.group([
            check.equal(actual.file, expected.file),
            check.equal(actual.line, (expected.line ?? 0) + 1)
        ]);
    }
});

const assertFailureLocation = defineCompositeAssertion({
    name: 'failure location',
    assert(check, result: RunResult, expected: SourceLocation) {
        const outcome = result.perTest[0]?.outcome;
        if (outcome?.kind !== 'fail' || outcome.failures[0].kind !== 'assertion') {
            throw new TypeError('Expected an assertion failure.');
        }
        const location = outcome.failures[0].checks[0].sourceLocations[0];
        return check.group([ check.equal(location.file, expected.file), check.equal(location.line, expected.line) ]);
    }
});

type LocatedMacroCase = {
    readonly applicationLocation: SourceLocation;
    readonly child: TestCase;
};

function subsequentMacroCase(): LocatedMacroCase {
    const subsequent = defineMacro(function laterBenchCase() {
        return benchTest('later macro', failingBody);
    });
    const callSite = captureSourceLocation();
    const child = subsequent();

    return { applicationLocation: resolveSourceLocation(callSite), child };
}

export const testNode = suite('Benchmark macro source locations', [
    test('preserves nested cross-facade macro definition and assertion locations', async function (scope) {
        const { applicationLocation, plan } = createNestedMacroPlan();
        const result = await execute(plan);
        const actual = resolveSourceLocation(plan.discoveredCases[0].definitionLocations[0]);

        scope.assert(assertMacroApplication, actual, applicationLocation);
        scope.assert.equal(plan.discoveredCases[0].definitionLocations.length, 3);
        scope.assert(assertFailureLocation, result, actual);
        return scope.assert.collect();
    }),
    test('restores macro locations after a factory throws', function (scope) {
        const broken = benchDefineMacro(function failingFactory() {
            throw new Error('factory failed');
        });

        scope.assert.throws(function () {
            return broken();
        }, { message: 'factory failed' });

        const plain = test('outside macro', failingBody);
        const { applicationLocation, child } = subsequentMacroCase();

        scope.assert.equal(plain.definitionLocations.length, 1);
        scope.assert.equal(child.definitionLocations.length, 2);
        scope.assert(assertMacroApplication, resolveSourceLocation(child.definitionLocations[0]), applicationLocation);
        return scope.assert.collect();
    })
]);
