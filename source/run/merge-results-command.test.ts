import { test } from '@overkill-dev/test';
import { mergeResultsCommand } from './merge-results-command.ts';

export const testNode = test('requires merge operands before loading configuration', async function (scope) {
    const result = await mergeResultsCommand(async function unexpectedConfig() {
        throw new Error('Merge operand validation must run before config loading.');
    }, { cwd: '/project', configPath: null, paths: [] });
    scope.assert.partialDeepEqual(result, {
        exitCode: 3,
        fallbackDiagnostics: [ 'Overkill argument error: Merge results requires at least one path.' ]
    });
    return scope.assert.collect();
});
