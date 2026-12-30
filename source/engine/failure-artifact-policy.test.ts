import { suite, test } from '@overkill-dev/test';

import { createTestEngine } from '../test-support/create-test-engine.ts';
import { microtestProfileSchema } from '../config/schema.ts';
import { formatFailure } from '../reporters/line-failure-rendering.ts';

import {
    defaultFailureArtifactPolicy,
    type FailureArtifactPolicy,
    serializeValue,
    type RunResult,
    type TestFailure
} from '../packages/engine/engine.entry-point.ts';
import { createReportingContext } from './reporting-context.ts';

const metadata = { annotations: {}, controls: {}, definitionLocations: [ { kind: 'unknown' } ] } as const;
const text = 'abcdefgh';
const limitedPolicy = {
    ...defaultFailureArtifactPolicy,
    serialization: { ...defaultFailureArtifactPolicy.serialization, stringBytes: 4 }
};

async function failedComparison(
    policy: FailureArtifactPolicy,
    beforeAssertion: (() => Promise<void>) | null
): Promise<RunResult> {
    const engine = createTestEngine();
    const plan = engine.createTestPlan(engine.createRoot({
        annotations: {},
        controls: {},
        title: 'diagnostics',
        children: [ engine.createTestCase({
            ...metadata,
            title: 'compares text',
            async body(scope) {
                await scope.drainMicrotasks();
                if (beforeAssertion !== null) {
                    await beforeAssertion();
                }
                scope.assert.equal(text, 'different');
                return scope.assert.collect();
            }
        }) ]
    }));
    return await engine.execute(plan, {
        debug: { mode: 'off' },
        failureArtifacts: policy,
        execution: { mode: 'serial-in-process' },
        retryPolicy: null,
        reporters: [],
        runFacts: {},
        startedAt: '1970-01-01T00:00:00.000Z'
    });
}

function firstAssertionFailure(result: RunResult): Extract<TestFailure, { readonly kind: 'assertion'; }> {
    const outcome = result.perTest[0]?.outcome;
    if (outcome?.kind !== 'fail') {
        throw new Error('Expected a failed comparison.');
    }
    const failure = outcome.failures[0];
    if (failure.kind !== 'assertion') {
        throw new Error('Expected a structured assertion failure.');
    }
    return failure;
}

export const testNode = suite('failure artifact policy', [
    test('legacy reporter contexts retain default failure rendering', async function (scope) {
        const result = await failedComparison(defaultFailureArtifactPolicy, null);
        const failure = firstAssertionFailure(result);
        const context = createReportingContext({ projectRoot: null });
        const legacy = { relativizeLocationPath: context.relativizeLocationPath };
        const rendered = formatFailure(failure, legacy);
        scope.assert.deepEqual(rendered, formatFailure(failure, context));
        scope.assert.deepEqual(
            rendered.filter(function isIndependentOfTestLocation(line) {
                return !line.startsWith('source: ');
            }),
            [ 'Expected values to be equal.', 'string hunk expected 1, actual 1', '- different', `+ ${text}` ]
        );
        return scope.assert.collect();
    }),
    test('profile limits default independently and reject unbounded values', function (scope) {
        const profile = microtestProfileSchema.parse({
            testFamily: 'microtest',
            failureArtifacts: { capturedOutputBytes: 16, debugRecordingBytes: 32, rendering: { diffLines: 2 } }
        });
        scope.assert.deepEqual(profile.failureArtifacts, {
            ...defaultFailureArtifactPolicy,
            capturedOutputBytes: 16,
            debugRecordingBytes: 32,
            rendering: { ...defaultFailureArtifactPolicy.rendering, capturedOutputBytes: 16, diffLines: 2 }
        });
        for (
            const capturedOutputBytes of [
                0,
                -1,
                1.5,
                Number.POSITIVE_INFINITY,
                Number.MAX_SAFE_INTEGER + 1
            ]
        ) {
            scope.assert.equal(
                microtestProfileSchema
                    .safeParse({
                        testFamily: 'microtest',
                        failureArtifacts: { capturedOutputBytes }
                    })
                    .success,
                false
            );
        }
        return scope.assert.collect();
    }),
    test('printed output keeps its own limit when a profile sets one', function (scope) {
        const profile = microtestProfileSchema.parse({
            testFamily: 'microtest',
            failureArtifacts: { capturedOutputBytes: 64, rendering: { capturedOutputBytes: 8 } }
        });
        scope.assert.equal(profile.failureArtifacts.capturedOutputBytes, 64);
        scope.assert.equal(profile.failureArtifacts.rendering.capturedOutputBytes, 8);
        return scope.assert.collect();
    }),
    test(
        'concurrent executions isolate serialization limits and restore their caller',
        async function (scope) {
            const [ short, full ] = await Promise.all([
                failedComparison(limitedPolicy, null),
                failedComparison(defaultFailureArtifactPolicy, null)
            ]);
            scope.assert.partialDeepEqual(firstAssertionFailure(short).checks[0].actual, {
                kind: 'string',
                value: 'abcd'
            });
            scope.assert.deepEqual(firstAssertionFailure(full).checks[0].actual, serializeValue(text));
            scope.assert.partialDeepEqual(serializeValue(text), { kind: 'string', value: text, truncation: null });
            return scope.assert.collect();
        }
    ),
    test('nested execution restores the surrounding serialization budget', async function (scope) {
        const result = await failedComparison(limitedPolicy, async function executeNestedComparison() {
            await failedComparison(defaultFailureArtifactPolicy, null);
        });
        scope.assert.partialDeepEqual(firstAssertionFailure(result).checks[0].actual, {
            kind: 'string',
            value: 'abcd'
        });
        return scope.assert.collect();
    }),
    test('human diff limits do not change structured assertion evidence', async function (scope) {
        const result = await failedComparison(defaultFailureArtifactPolicy, null);
        const failure = firstAssertionFailure(result);
        const context = createReportingContext({
            projectRoot: null,
            failureArtifacts: {
                ...defaultFailureArtifactPolicy,
                rendering: { ...defaultFailureArtifactPolicy.rendering, diffLines: 1, valueBytes: 3 }
            }
        });
        const rendered = formatFailure(failure, context).join('\n');
        scope.assert.equal(rendered.includes('truncated'), true);
        scope.assert.equal(rendered.includes(text), false);
        scope.assert.deepEqual(failure.checks[0].actual, serializeValue(text));
        return scope.assert.collect();
    })
]);
