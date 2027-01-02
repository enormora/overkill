import { suite, table } from '@overkill-dev/test';
import type { FailedCheck, FailedCompositeCheck } from '../../assertion-protocol/assertion-node-shape.ts';
import { serializeValue } from '../../compare/serialized-value.ts';
import type { TestFailure } from '../../engine/run-result.ts';
import type { RunResult } from '../../packages/engine/engine.entry-point.ts';
import { runBrowserCases } from './support/browser-run.ts';

const engines = [ 'chromium', 'firefox', 'webkit' ] as const;

type CaseResult = RunResult['perTest'][number];

function isCompositeCheck(check: FailedCheck): check is FailedCompositeCheck {
    return check.kind === 'composite';
}

async function runLocatorCase(engine: string, caseTitle: string): Promise<RunResult> {
    return await runBrowserCases({
        file: new URL('./support/locator-checks.ts', import.meta.url),
        engine,
        caseTitle,
        retries: null,
        hardMilliseconds: 65_000
    });
}

function readFailures(executed: CaseResult): readonly TestFailure[] {
    return executed.outcome?.kind === 'fail' ? executed.outcome.failures : [];
}

function readFailureKinds(executed: CaseResult): readonly string[] {
    return readFailures(executed).map(function readKind({ kind }) {
        return kind;
    });
}

function readPageChecks(result: RunResult): readonly FailedCompositeCheck[] {
    return result.perTest.flatMap(readFailures).flatMap(function readChecks(failure) {
        return failure.kind === 'assertion' ? failure.checks.filter(isCompositeCheck) : [];
    });
}

function readActualValues(result: RunResult): readonly unknown[] {
    return readPageChecks(result).map(function readActual({ actual }) {
        return actual;
    });
}

export const testNode = suite('Locator checks in a real browser', [
    table({
        title: 'wait for a delayed update',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const result = await runLocatorCase(scope.parameters, 'wait for a delayed update');
            scope.assert.deepEqual(
                { errors: result.runnerErrors, passed: result.summary.passed, status: result.status },
                { errors: [], passed: 1, status: 'passed' }
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'report what the page showed instead',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const result = await runLocatorCase(scope.parameters, 'report unmet conditions');
            const shown = [ 'Payment pending', undefined, 'visible', undefined, 'attached', '1', '/pending' ];
            const expectedValues = shown.map(serializeValue);
            scope.assert.deepEqual<unknown, unknown>(readActualValues(result), expectedValues);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'explain an ambiguous locator',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const result = await runLocatorCase(scope.parameters, 'report an ambiguous locator');
            const [ failed ] = readPageChecks(result);
            scope.assert.match(failed?.children[0].summary ?? '', /strict mode violation/u);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'say what they waited for before and at the soft timeout',
        cases: engines,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const result = await runLocatorCase(scope.parameters, 'around the soft timeout');
            const failureKinds = result.perTest.map(readFailureKinds);
            scope.assert.deepEqual(failureKinds, [ [], [ 'assertion' ], [ 'assertion', 'timeout' ] ]);
            return scope.assert.collect();
        }
    })
]);
