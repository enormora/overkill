import assert from 'node:assert/strict';
import type { MutationCoverageMode } from '../../../../test-support/mutation-campaign-evidence.ts';
import type { MutationMode } from './mutation-project.test.ts';

export type MutationCampaignInvocation = {
    readonly core: string;
    readonly mode: MutationMode;
    readonly seed: string;
    readonly coverage: MutationCoverageMode;
    readonly catalog: boolean;
    readonly files: readonly string[];
    readonly plugins: readonly string[];
    readonly targets: readonly string[];
};

type CampaignMutation = {
    readonly mutatorName: string;
    readonly status: string;
    readonly statusReason: string | undefined;
};
type CampaignResult = { readonly results: readonly CampaignMutation[]; };
type Campaign = { readonly runMutationTest: () => Promise<readonly CampaignMutation[]>; };
type CampaignConstructor = new (configuration: unknown) => Campaign;

function isCampaignConstructor(candidate: unknown): candidate is CampaignConstructor {
    if (typeof candidate !== 'function') {
        return false;
    }
    const prototype: unknown = Reflect.get(candidate, 'prototype');
    return typeof prototype === 'object' && prototype !== null &&
        typeof Object.getOwnPropertyDescriptor(prototype, 'runMutationTest')?.value === 'function';
}

async function loadCampaign(core: string): Promise<CampaignConstructor> {
    const module: unknown = await import(core);
    const candidate: unknown = typeof module === 'object' && module !== null
        ? Object.getOwnPropertyDescriptor(module, 'Stryker')?.value
        : undefined;
    if (!isCampaignConstructor(candidate)) {
        throw new TypeError('Expected the Stryker campaign constructor.');
    }
    return candidate;
}

export async function executeMutationCampaign(invocation: MutationCampaignInvocation): Promise<CampaignResult> {
    const { core, mode, seed, coverage, catalog, files, plugins, targets } = invocation;
    const options = {
        testRunner: 'overkill',
        plugins: Array.from(plugins),
        reporters: catalog ? [ 'catalog' ] : [],
        files: Array.from(files),
        mutate: [ ...targets, '!*.test.mjs', '!overkill.config.mjs', '!catalog-reporter.mjs', '!cost-lifecycle.mjs' ],
        testFiles: files.filter(function (file) {
            return file.endsWith('.test.mjs');
        }),
        overkill: { configPath: 'overkill.config.mjs', freshState: mode.freshState, seed },
        mutator: { excludedMutations: [ 'BlockStatement' ] },
        concurrency: 1,
        maxTestRunnerReuse: 1000,
        disableBail: true,
        incremental: false,
        coverageAnalysis: coverage,
        logLevel: 'off',
        fileLogLevel: 'off',
        timeoutMS: 30_000,
        dryRunTimeoutMinutes: 2,
        cleanTempDir: 'always'
    };
    const Campaign = await loadCampaign(core);
    const campaign = new Campaign(options);
    const results = await campaign.runMutationTest();
    return {
        results: results.filter(function isIncluded(result) {
            if (result.mutatorName !== 'BlockStatement') {
                return true;
            }
            assert.equal(result.status, 'Ignored');
            assert.equal(result.statusReason, 'Ignored because of excluded mutation "BlockStatement"');
            return false;
        })
    };
}
