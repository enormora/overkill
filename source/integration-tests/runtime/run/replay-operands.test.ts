import { suite, test } from '@overkill-dev/test';

import { normalizeConfig } from '../../../config/config.ts';
import { createReplayCommands } from '../../../run/replay-commands.ts';
import { orchestrator } from '../../../packages/run/run.entry-point.ts';

export const testNode = suite('replay command operands', [
    test(
        'routes witness operands through the public operation and reports missing input',
        async function (scope) {
            const commands = createReplayCommands(async function config() {
                return { ...normalizeConfig({}), configPath: null };
            }, orchestrator);
            const result = await commands.replayWitness({
                cwd: process.cwd(),
                configPath: null,
                arguments: [ 'missing-replay-input.json', 'cases' ]
            });
            scope.assert.equal(result.exitCode, 3);
            scope.assert.includes(result.fallbackDiagnostics.join('\n'), 'Cannot read replay input');
            return scope.assert.collect();
        }
    )
]);
