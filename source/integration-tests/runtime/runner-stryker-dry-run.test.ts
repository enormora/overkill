import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite } from '@overkill-dev/test';

import { adapterUrl, engineUrl, configUrl } from './support/stryker-fixture-modules.ts';
import { executeMutationScript } from './support/stryker-script.ts';
import {
    strykerDryRunScript,
    structuredDryRunScenarios,
    failedDryRunScenarios
} from './support/stryker-dry-run-scripts.ts';
import { mutationExecutionModes } from './support/stryker-execution-modes.ts';

const modes = [
    ...mutationExecutionModes.map(function executionMode(mode) {
        return { ...mode, scenario: structuredDryRunScenarios.join(' + '), campaign: 'none' };
    }),
    ...([ 'in-process', 'supervised-process' ] as const).map(function failedCampaigns(processModel) {
        return {
            processModel,
            freshState: false,
            scenario: failedDryRunScenarios.join(' + '),
            campaign: import.meta.resolve('@stryker-mutator/core')
        };
    })
];

export const testNode = suite(
    'Stryker structured dry runs',
    [ table({
        title: 'returns native dry-run evidence across execution boundaries',
        cases: modes,
        caseTitle(mode) {
            return `${mode.processModel} freshState ${String(mode.freshState)} ${mode.scenario} ${
                mode.campaign === 'none'
                    ? 'plugin result'
                    : 'aborts campaign without a score'
            }`;
        },
        async test(scope) {
            const mode = scope.parameters;

            const createdDirectory = await mkdtemp(join(tmpdir(), 'overkill-stryker-dry-run-'));
            const cwd = await realpath(createdDirectory);
            scope.cleanup(async function removeProject() {
                await rm(cwd, { recursive: true, force: true });
            });
            const output = await executeMutationScript(strykerDryRunScript, [
                adapterUrl,
                engineUrl,
                configUrl,
                mode.processModel,
                String(mode.freshState),
                mode.campaign,
                import.meta.resolve('@stryker-mutator/api/test-runner')
            ], cwd);
            scope.assert.equal(output, 'dry run passed\n');
            return scope.assert.collect();
        }
    }) ]
);
