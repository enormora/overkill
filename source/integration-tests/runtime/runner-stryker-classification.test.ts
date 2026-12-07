import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite } from '@overkill-dev/test';

import { adapterUrl, engineUrl, configUrl } from './support/stryker-fixture-modules.ts';
import { executeMutationScript } from './support/stryker-script.ts';
import { booleanSubject, writeInstrumentedBooleanMutants } from './support/stryker-instrumented-subject.ts';
import { strykerClassificationScript } from './support/stryker-classification-scripts.ts';

const consoleLines: Readonly<Record<string, string>> = {
    console: 'console sentinel\n',
    'cleanup-policy': 'cleanup policy sentinel\n'
};

const mutationScenarios = [
    'assertion',
    'body',
    'contract',
    'cleanup',
    'console',
    'permission',
    'cleanup-policy',
    'rejection',
    'exception',
    'kill-cleanup-timeout',
    'kill-cleanup-error-timeout',
    'continued-timeout',
    'continued-cleanup-error-timeout',
    'leak'
];
const modes = [
    { processModel: 'in-process', freshState: false },
    { processModel: 'in-process', freshState: true },
    { processModel: 'supervised-process', freshState: false }
];

function authorMutationSubject(scenarios: readonly string[]): string {
    if (scenarios.length === 1) {
        return booleanSubject;
    }

    const exports = Array.from(scenarios.keys(), function exportMutation(index) {
        return `export function mutantValue${index}() { return true; }`;
    });
    return exports.join('\n');
}

function expectedConsoleOutput(scenarios: readonly string[]): string {
    const lines = scenarios.map(function readConsoleLine(scenario) {
        return consoleLines[scenario] ?? '';
    });
    return lines.join('');
}

export const testNode = suite(
    'Stryker mutant classification',
    [ table({
        title: 'classifies mutant outcomes across execution boundaries',
        cases: modes.flatMap(function executionMode(mode) {
            const group = { mode, scenarios: mutationScenarios };
            return mode.freshState || mode.processModel === 'supervised-process'
                ? [ group, { mode, scenarios: [ 'pre-case' ] } ]
                : group;
        }),
        caseTitle({ mode, scenarios }) {
            return [ mode.processModel, String(mode.freshState), scenarios.join(' + ') ].join(', ');
        },
        async test(scope) {
            const { mode, scenarios } = scope.parameters;

            const createdDirectory = await mkdtemp(join(tmpdir(), 'overkill-stryker-classification-'));
            const cwd = await realpath(createdDirectory);
            scope.cleanup(async function removeProject() {
                await rm(cwd, { recursive: true, force: true });
            });
            const mutants = await writeInstrumentedBooleanMutants(cwd, authorMutationSubject(scenarios));
            const output = await executeMutationScript(strykerClassificationScript, [
                adapterUrl,
                engineUrl,
                configUrl,
                JSON.stringify({ mutants, scenarios }),
                mode.processModel,
                String(mode.freshState),
                import.meta.resolve('@stryker-mutator/api/test-runner')
            ], cwd);
            const prefix = mode.processModel === 'in-process' && !mode.freshState
                ? expectedConsoleOutput(scenarios)
                : '';
            scope.assert.equal(output, `${prefix}classification passed\n`);
            return scope.assert.collect();
        }
    }) ]
);
