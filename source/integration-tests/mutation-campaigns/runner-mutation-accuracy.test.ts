import { table, suite, test } from '@overkill-dev/test';
import { z } from 'zod/v4';
import {
    sourceMutationModules,
    resolveMutationModules,
    type MutationMode
} from '../runtime/fixtures/mutation-evidence/mutation-project.test.ts';
import { compareMutationCampaigns } from '../../test-support/mutation-campaign-evidence.ts';
import { integrationSdkBuild } from '../../test-support/integration-sdk-build.ts';
import { mutationCacheScript } from '../runtime/fixtures/mutation-evidence/mutation-cache.test.ts';
import { executeMutationScript } from '../runtime/support/stryker-script.ts';
import { captureMutationCampaigns } from './support/mutation-accuracy-driver.ts';

const projectUrl = new URL(
    '../runtime/fixtures/mutation-evidence/mutation-project.test.ts',
    import.meta.url
);
const modules = integrationSdkBuild === null
    ? sourceMutationModules
    : resolveMutationModules(integrationSdkBuild, 'js');
const cacheModes: readonly MutationMode[] = [
    { processModel: 'in-process', freshState: false },
    { processModel: 'in-process', freshState: true },
    { processModel: 'supervised-process', freshState: false }
];

export const testNode = suite('mutation campaign accuracy', [
    test('preserves mutant classification and test identity across execution models', async function (scope) {
        const campaigns = await captureMutationCampaigns(modules, [
            { mode: { processModel: 'in-process', freshState: false }, seed: '42', coverage: 'perTest' },
            { mode: { processModel: 'supervised-process', freshState: true }, seed: '42', coverage: 'off' }
        ]);

        compareMutationCampaigns(campaigns);
        scope.assert.deepEqual(
            campaigns.map(function killedCount(evidence) {
                return evidence
                    .mutants
                    .filter(function killed(mutant) {
                        return mutant.status === 'Killed';
                    })
                    .length;
            }),
            [ 6, 6 ]
        );
        return scope.assert.collect();
    }),
    table({
        title: 'documents fresh-state cache limitations',
        cases: cacheModes,
        caseTitle(mode) {
            return `${mode.processModel}, ${String(mode.freshState)}`;
        },
        async test(scope) {
            const mode = scope.parameters;

            const output = await executeMutationScript(mutationCacheScript, [
                projectUrl.href,
                JSON.stringify([ modules, mode ])
            ], process.cwd());
            const result = z
                .strictObject({
                    status: z.enum([ 'survived', 'killed' ]),
                    testsCompleted: z.literal(1)
                })
                .parse(JSON.parse(output));
            scope.assert.equal(
                result.status,
                mode.freshState || mode.processModel === 'supervised-process'
                    ? 'killed'
                    : 'survived'
            );
            return scope.assert.collect();
        }
    })
]);
