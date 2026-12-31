import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite, table, test } from '@overkill-dev/test';
import type { RunFilter } from '../../run/run-request-types.ts';
import type { IntegrationProfileConfig } from '../../config/types.ts';
import type { PerTestResult, RunResult } from '../../packages/engine/engine.entry-point.ts';
import { orchestrator } from '../../run/run-orchestrator.entry-point.ts';
import { all, runtimeVariant, suite as inSuite, title } from '../../run/run-selection-filters.ts';
import {
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest,
    isolatedRunStateDirectory
} from '../../test-support/run-command-factory.ts';
import { summarizeResult } from './support/test-run-summary.ts';

type SessionRun = {
    readonly filter: RunFilter;
    readonly retries: IntegrationProfileConfig['retries'];
};

const engines = [ 'chromium', 'firefox', 'webkit' ] as const;
const cleanupMilliseconds = 5000;
const unhurriedMilliseconds = 60_000;
const pageSession = relative(process.cwd(), fileURLToPath(import.meta.resolve('./support/page-session.ts')));

function engineTitle(engine: string): string {
    return engine;
}

async function runSession(session: SessionRun): Promise<RunResult> {
    const { filter, retries } = session;
    return await orchestrator.run({
        config: defaultRunConfig({
            profiles: {
                browser: {
                    ...defaultIntegrationProfile({
                        execution: { processModel: 'worker-pool', scheduling: 'serial', maxWorkers: 1 },
                        files: { include: [ pageSession ], exclude: [] },
                        timeouts: {
                            collectionMilliseconds: 30_000,
                            softMilliseconds: unhurriedMilliseconds,
                            hardMilliseconds: unhurriedMilliseconds + cleanupMilliseconds
                        }
                    }),
                    retries
                }
            },
            runtimeStateDir: isolatedRunStateDirectory()
        }),
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({
            profile: 'browser',
            paths: [ pageSession ],
            selection: { kind: 'filter', filter },
            workers: 1
        })
    });
}

type TestReport = { readonly outcome: unknown; readonly title: string; readonly verdict: string; };

function reportTest(result: PerTestResult): TestReport {
    const summary = summarizeResult(result);
    return { ...summary, outcome: JSON.parse(summary.outcome) };
}

function reportsByEngine(result: RunResult): Readonly<Record<string, readonly TestReport[]>> {
    const byEngine = Object.groupBy(result.perTest, function readEngine({ workId }) {
        return workId.runtimes[0]?.dimensions.engine ?? 'unknown';
    });
    return Object.fromEntries(
        Object.entries(byEngine).map(function reportEngine([ engine, tests = [] ]) {
            return [ engine, tests.map(reportTest) ];
        })
    );
}

function describeEnding(result: RunResult, testTitle: string): string {
    const ended = result.perTest.find(function hasTitle({ id }) {
        return id.title === testTitle;
    });
    const error = result.runnerErrors.find(function concernsTest({ attributedTo }) {
        return attributedTo?.title === testTitle;
    });
    const errors = error === undefined ? [] : [ `${error.subtype}: ${error.message}` ];
    return [ String(ended?.verdict), ...errors ].join(' with ');
}

const documentEndings = [
    [
        'known to the host only',
        /^inconclusive with loader: The page could not load the test: The page has no test/u
    ],
    [
        'leaves an error uncaught',
        /^crashed with uncaught-exception: Uncaught exception: test uncaught error$/u
    ],
    [
        'loses its page to a navigation',
        /^crashed with crash: The page was closed or replaced before its test finished\.$/u
    ],
    [ 'uses the globals of the page', /^pass$/u ]
] as const;

export const testNode = suite('Page runtime in a real browser', [
    test('gives a test the same outcome in every engine as on the host', async function (scope) {
        const result = await runSession({
            filter: inSuite('portable'),
            retries: null
        });
        const reports = reportsByEngine(result);
        for (const engine of engines) {
            scope.assert.deepEqual<unknown, unknown>(reports[engine], reports.none);
        }
        scope.assert.deepEqual(result.runnerErrors, []);
        return scope.assert.collect();
    }),
    table({
        title: 'keeps a lost page and a broken test apart from the next test',
        cases: engines,
        caseTitle: engineTitle,
        async test(scope) {
            const result = await runSession({
                filter: all([ runtimeVariant('page', scope.parameters), inSuite('document') ]),
                retries: null
            });
            for (const [ testTitle, ending ] of documentEndings) {
                scope.assert.match(describeEnding(result, testTitle), ending);
            }
            return scope.assert.collect();
        }
    }),
    table({
        title: 'retries in a fresh document',
        cases: engines,
        caseTitle: engineTitle,
        async test(scope) {
            const { perTest } = await runSession({
                filter: all([
                    runtimeVariant('page', scope.parameters),
                    title('finds what an earlier attempt left behind')
                ]),
                retries: { maxAttempts: 2, artifacts: 'all' }
            });
            scope.assert.deepEqual(
                perTest.flatMap(function readVerdicts({ attempts }) {
                    return attempts.map(function readVerdict({ verdict }) {
                        return verdict;
                    });
                }),
                [ 'fail', 'fail' ]
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'cancels a test that exceeds its time limit',
        cases: engines,
        caseTitle: engineTitle,
        async test(scope) {
            const { perTest } = await runSession({
                filter: all([ runtimeVariant('page', scope.parameters), title('waits for its cancellation') ]),
                retries: null
            });
            scope.assert.deepEqual(
                perTest.map(function readFailures({ outcome }) {
                    return outcome?.kind === 'fail'
                        ? outcome.failures.map(function readKind({ kind }) {
                            return kind;
                        })
                        : outcome;
                }),
                [ [ 'timeout' ] ]
            );
            return scope.assert.collect();
        }
    })
]);
