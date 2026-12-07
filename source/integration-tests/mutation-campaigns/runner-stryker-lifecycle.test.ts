import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { table, suite, test, type TestScope } from '@overkill-dev/test';

import { strykerCampaignScript, strykerHitLimitScript } from '../runtime/support/stryker-campaign-scripts.ts';
import { strykerCoverageScript } from '../runtime/support/stryker-coverage-scripts.ts';
import { strykerIdentityScript } from '../runtime/support/stryker-identity-scripts.ts';
import {
    createMutationProject,
    verifyReusedMutationLifecycle
} from '../runtime/support/stryker-lifecycle-fixture.ts';
import { engineUrl, configUrl, adapterUrl } from '../runtime/support/stryker-fixture-modules.ts';
import { executeMutationScript } from '../runtime/support/stryker-script.ts';
import {
    booleanSubject,
    writeInstrumentedBooleanMutants,
    writeInstrumentedSubject
} from '../runtime/support/stryker-instrumented-subject.ts';

const coverageSubject = `${booleanSubject} export function untouched() { return true; } export const initial = true;`;

const representativeModes = [
    { processModel: 'in-process', freshState: false },
    { processModel: 'supervised-process', freshState: true }
] as const;
type CampaignMode = {
    readonly processModel: typeof representativeModes[number]['processModel'];
    readonly freshState: boolean;
    readonly looping: boolean;
    readonly coverageAnalysis: 'all' | 'off' | 'perTest';
};

const verifyCampaign = defineCompositeAssertion({
    name: 'verify campaign',
    async assert(check, registerCleanup: TestScope['cleanup'], mode: CampaignMode) {
        const cwd = await createMutationProject(registerCleanup, 'overkill-stryker-campaign-');
        const output = await executeMutationScript(strykerCampaignScript, [
            import.meta.resolve('@stryker-mutator/core'),
            adapterUrl,
            engineUrl,
            configUrl,
            mode.processModel,
            String(mode.freshState),
            mode.looping ? '100' : '1',
            mode.coverageAnalysis,
            String(mode.looping)
        ], cwd);
        return check.equal(output, 'campaign passed\n');
    }
});

export const testNode = suite('Stryker execution lifecycle', [
    test('tracks swallowed hit limits, cleanup coverage, and counter reset', async function (scope) {
        const cwd = await createMutationProject(scope.cleanup, 'overkill-stryker-hit-limit-');
        const mutant = await writeInstrumentedSubject(cwd, booleanSubject);
        const output = await executeMutationScript(strykerHitLimitScript, [
            mutant,
            adapterUrl,
            engineUrl,
            configUrl
        ], cwd);
        scope.assert.equal(output, 'hit limit passed\n');
        return scope.assert.collect();
    }),
    table({
        title: 'freshState preserves mutation identities across sandboxes',
        cases: representativeModes,
        caseTitle({ processModel, freshState }) {
            return [ processModel, String(freshState) ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel, freshState } = scope.parameters;

            const outputs: string[] = [];
            for (const identityCheck of [ 'campaign', 'independent-sandbox' ]) {
                const cwd = await createMutationProject(scope.cleanup, `overkill-stryker-identity-${identityCheck}-`);
                const mutant = await writeInstrumentedSubject(cwd, booleanSubject);
                outputs.push(
                    await executeMutationScript(strykerIdentityScript, [
                        adapterUrl,
                        engineUrl,
                        configUrl,
                        processModel,
                        String(freshState),
                        mutant,
                        identityCheck
                    ], cwd)
                );
            }
            scope.assert.equal(outputs[0], outputs[1]);
            return scope.assert.collect();
        }
    }),
    test('reused state executes mutants without supporting reload', async function (scope) {
        await scope.assert(verifyReusedMutationLifecycle);
        return scope.assert.collect();
    }),
    table({
        title: 'freshState coverage',
        cases: [
            { processModel: 'in-process', freshState: false, coverageAnalysis: 'all' },
            { processModel: 'supervised-process', freshState: true, coverageAnalysis: 'perTest' }
        ] as const,
        caseTitle({ processModel, freshState, coverageAnalysis }) {
            return [ processModel, String(freshState), coverageAnalysis ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel, freshState, coverageAnalysis } = scope.parameters;

            const cwd = await createMutationProject(scope.cleanup, 'overkill-stryker-coverage-');
            const mutants = await writeInstrumentedBooleanMutants(cwd, coverageSubject);
            const output = await executeMutationScript(strykerCoverageScript, [
                JSON.stringify(mutants),
                adapterUrl,
                engineUrl,
                configUrl,
                processModel,
                String(freshState),
                coverageAnalysis
            ], cwd);
            scope.assert.equal(output, 'coverage passed\n');
            await scope.assert(verifyCampaign, scope.cleanup, {
                processModel,
                freshState,
                looping: false,
                coverageAnalysis
            });
            return scope.assert.collect();
        }
    }),
    test('fresh supervised execution reaps a synchronous loop', async function (scope) {
        await scope.assert(verifyCampaign, scope.cleanup, {
            processModel: 'supervised-process',
            freshState: true,
            looping: true,
            coverageAnalysis: 'off'
        });
        return scope.assert.collect();
    })
]);
