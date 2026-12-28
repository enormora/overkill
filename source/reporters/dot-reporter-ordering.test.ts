import { suite, test } from '@overkill-dev/test';

import { resolveRootTestAnnotations } from '../test-backbone/test-data.ts';
import { defaultFailureArtifactPolicy } from '../packages/engine/engine.entry-point.ts';
import { createDotReporter } from './dot-reporter.ts';
import type { TerminalOutput } from './terminal.ts';

type FakeTerminal = {
    readonly output: TerminalOutput;
    readonly text: () => string;
};

function createFakeTerminal(columns: number): FakeTerminal {
    let text = '';

    return {
        output: {
            columns,
            off() {
                return undefined;
            },
            on() {
                return undefined;
            },
            write(value) {
                text = `${text}${value}`;
            }
        },
        text() {
            return text;
        }
    };
}

export const testNode = suite('Dot reporter ordering', [
    test('dot reporter prints order and seed on run start', async function (scope) {
        const terminal = createFakeTerminal(80);
        const reporter = createDotReporter({
            interactive: false,
            stdout: terminal.output
        })({
            failureArtifacts: defaultFailureArtifactPolicy,
            relativizeLocationPath(location) {
                return location.file;
            }
        });

        await reporter.onEvent({
            facts: {
                execution: { order: 'seeded' },
                reproducibility: { seed: '123' }
            },
            kind: 'run-start',
            root: { annotations: resolveRootTestAnnotations({}), title: 'source' },
            startedAt: '2026-07-15T00:00:00.000Z'
        });

        scope.assert.equal(terminal.text(), 'order=seeded seed=123\n');

        return scope.assert.collect();
    })
]);
