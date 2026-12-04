import { suite, test, type TestScope } from '@overkill-dev/test';

import { serializeValue } from '../compare/serialized-value.ts';
import { createBinaryDiff } from '../diff/binary-diff.ts';
import type { RunnerError } from '../engine/run-result.ts';
import { createReportingContext } from '../engine/reporting-context.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { createBriefFinalResultReporter } from './brief-final-result-reporter.ts';
import { createBriefReporter } from './brief-reporter.ts';

const reporting = createReportingContext({ projectRoot: null });
const context = { id: null, startedAt: null, facts: null };
const error: RunnerError = {
    attributedTo: null,
    attributedToAttempt: null,
    cause: { expected: 2, actual: 1 },
    diagnostics: [],
    message: 'same message',
    subtype: 'loader'
};

const errorEvent = { kind: 'runner-error', error } as const;

async function countRenderedErrors(cause: unknown): Promise<number> {
    const diagnostic = { ...error, cause };
    const result = { ...runResultFactory.build(), runnerErrors: [ diagnostic, diagnostic ] };
    const output = await createBriefFinalResultReporter()(reporting).onResult({ context, result }) ?? [];
    return output
        .filter(function isRunnerError(line) {
            return line.text === 'runner-error same message';
        })
        .length;
}

export const testNode = suite('brief diagnostic grouping', [
    test('counts live occurrences while printing the first detail immediately', async function (scope: TestScope) {
        const reporter = createBriefReporter()(reporting);
        scope.require.notNull(reporter.onFinish);
        const first = await reporter.onEvent(errorEvent) ?? [];
        scope.assert.partialDeepEqual(first, [ { text: 'runner-error same message' } ]);
        for (let index = 0; index < 4; index += 1) {
            scope.assert.deepEqual(await reporter.onEvent(errorEvent) ?? [], []);
        }
        const output = await reporter.onFinish({ context, result: runResultFactory.build() });
        scope.assert.partialDeepEqual(output?.slice(0, 1) ?? [], [ {
            text: 'Repeated diagnostic: same message occurrences=5 omitted-members=2 ' +
                'members=run runner error 0; run runner error 1; run runner error 2'
        } ]);
        return scope.assert.collect();
    }),
    test('prints runner errors after finish and starts the next instance empty', async function (scope: TestScope) {
        const reporter = createBriefReporter()(reporting);
        scope.require.notNull(reporter.onFinish);
        const first = await reporter.onEvent(errorEvent) ?? [];
        await reporter.onFinish({ context, result: runResultFactory.build() });
        scope.assert.deepEqual(await reporter.onEvent(errorEvent) ?? [], first);
        scope.assert.deepEqual(await createBriefReporter()(reporting).onEvent(errorEvent) ?? [], first);
        return scope.assert.collect();
    }),
    test('compares full final diagnostics and retains individual results', async function (scope) {
        const missing = { ...error, cause: { nested: { kind: 'unavailable', reason: 'depth' } } };
        const errors = [
            error,
            { ...error, cause: { actual: 1, expected: 2 } },
            {
                ...error,
                cause: { actual: 3, expected: 2 }
            },
            missing,
            missing
        ];
        const result = { ...runResultFactory.build(), runnerErrors: errors };
        const output = await createBriefFinalResultReporter()(reporting).onResult({ context, result }) ?? [];
        scope.assert.equal(
            output
                .filter(function (line) {
                    return line.text === 'runner-error same message';
                })
                .length,
            4
        );
        const totals = output.filter(function (line) {
            return line.text.startsWith('Repeated diagnostic: ');
        });
        scope.assert.deepEqual(
            [ totals.length, totals[0]?.text.includes('occurrences=2 omitted-members=0') ],
            [ 1, true ]
        );
        scope.assert.equal(result.runnerErrors.length, 5);
        scope.assert.equal(output[0]?.annotation?.severity, 'error');
        return scope.assert.collect();
    }),
    test('requires matching assertion locations and complete operands', async function (scope) {
        const truncated = 'shared prefix'.repeat(1000);
        const checks = [
            { actual: 1 },
            { actual: 1 },
            { actual: 2 },
            { actual: 1, sourceLocations: [ { kind: 'known' as const, line: 40 } ] as const },
            { actual: truncated },
            { actual: truncated }
        ];
        const result = runResultFactory.build({
            perTest: checks.map(function (check) {
                return {
                    outcome: { kind: 'fail', checks: [ { ...check, summary: 'same assertion' } ] }
                };
            })
        });
        const output = await createBriefFinalResultReporter()(reporting).onResult({ context, result }) ?? [];
        scope.assert.equal(
            output
                .filter(function (line) {
                    return line.text.startsWith('fail ');
                })
                .length,
            5
        );
        scope.assert.equal(
            output
                .filter(function (line) {
                    return line.text.includes('occurrences=2');
                })
                .length,
            1
        );
        return scope.assert.collect();
    }),
    test('requires both complete operands to group binary diffs', async function (scope) {
        const actual = [ 1, 2 ];
        const expected = [ 1, 3 ];
        const diff = createBinaryDiff(expected, actual);
        const operands = {
            actual: serializeValue(Uint8Array.from(actual)),
            expected: serializeValue(Uint8Array.from(expected))
        };
        scope.assert.equal(await countRenderedErrors({ diff }), 2);
        scope.assert.equal(await countRenderedErrors({ diff, actual: operands.actual }), 2);
        scope.assert.equal(await countRenderedErrors({ diff, ...operands }), 1);
        return scope.assert.collect();
    }),
    test('groups encoded circular evidence and leaves inaccessible evidence individual', async function (scope) {
        const circular = new Map<string, unknown>();
        circular.set('self', circular);
        const inaccessible = {
            get nested(): never {
                throw new Error('Grouping must not invoke diagnostic accessors.');
            }
        };
        scope.assert.equal(await countRenderedErrors(circular), 2);
        scope.assert.equal(await countRenderedErrors(serializeValue(circular)), 1);
        scope.assert.equal(await countRenderedErrors(inaccessible), 2);
        return scope.assert.collect();
    }),
    test('keeps bounded state and continues counting admitted groups', async function (scope) {
        const large = 'x'.repeat(240_000);
        const overflow = { ...error, cause: { large } };
        const result = {
            ...runResultFactory.build(),
            runnerErrors: [
                error,
                overflow,
                { ...overflow, cause: { large, variant: 1 } },
                { ...overflow, cause: { large, variant: 2 } },
                { ...overflow, cause: { large, variant: 3 } },
                overflow,
                { ...overflow, cause: { large, variant: 3 } },
                error
            ]
        };
        const output = await createBriefFinalResultReporter()(reporting).onResult({ context, result }) ?? [];
        const totals = output.filter(function (line) {
            return line.text.startsWith('Repeated diagnostic: ');
        });
        scope.assert.equal(totals.length, 2);
        scope.assert.true(totals.every(function (line) {
            return line.text.includes('occurrences=2');
        }));
        scope.assert.equal(
            output
                .filter(function (line) {
                    return line.text === 'runner-error same message';
                })
                .length,
            6
        );
        return scope.assert.collect();
    })
]);
