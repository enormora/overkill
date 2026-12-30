import { table } from '@overkill-dev/test';

import { createReplayCommands } from './replay-commands.ts';

export const testNode = table({
    title: 'rejects invalid operand counts before loading configuration',
    cases: [
        { command: 'replayRun', args: [], message: 'Replay requires one retained run id.' },
        { command: 'replayRun', args: [ 'first', 'second' ], message: 'Replay requires one retained run id.' },
        { command: 'replayWitness', args: [], message: 'Witness replay requires a path and --profile.' },
        {
            command: 'replayWitness',
            args: [ 'witness.json' ],
            message: 'Witness replay requires a path and --profile.'
        },
        {
            command: 'replayWitness',
            args: [ 'witness.json', 'cases', 'extra' ],
            message: 'Witness replay requires a path and --profile.'
        }
    ],
    caseTitle(entry) {
        return `${entry.command}, ${entry.args.length}`;
    },
    async test(scope) {
        const entry = scope.parameters;

        const commands = createReplayCommands(async function unexpectedConfig() {
            throw new Error('Must validate operands before config.');
        }, {
            async replayWithReporterDelivery() {
                throw new Error('Must validate operands before replaying a run.');
            },
            async replayWitnessWithReporterDelivery() {
                throw new Error('Must validate operands before replaying a witness.');
            }
        });
        const command = entry.command === 'replayRun' ? commands.replayRun : commands.replayWitness;
        const result = await command({ cwd: '/project', configPath: null, arguments: entry.args });
        scope.assert.equal(result.exitCode, 3);
        scope.assert.deepEqual(result.fallbackDiagnostics, [ `Overkill argument error: ${entry.message}` ]);
        return scope.assert.collect();
    }
});
