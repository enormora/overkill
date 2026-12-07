import { z } from 'zod/v4';
import { executeMutationScript } from '../../runtime/support/stryker-script.ts';
import {
    campaignEvidenceSchema,
    compareMutationCampaigns,
    type CampaignEvidence,
    type MutationCoverageMode
} from '../../../test-support/mutation-campaign-evidence.ts';
import type {
    MutationMode,
    MutationModuleUrls
} from '../../runtime/fixtures/mutation-evidence/mutation-project.test.ts';

const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
const accuracyUrl = new URL(
    `../../runtime/fixtures/mutation-evidence/mutation-accuracy.test.${extension}`,
    import.meta.url
);
const script = `
const { accuracyCampaign } = await import(process.argv[1]);
const [modules, requests] = JSON.parse(process.argv[2]);
const campaigns = [];
for (const { mode, seed, coverage } of requests) {
    campaigns.push(await accuracyCampaign(modules, mode, seed, coverage));
}
process.stdout.write(JSON.stringify(campaigns));
`;

type AccuracyRequest = {
    readonly mode: MutationMode;
    readonly seed: string;
    readonly coverage: MutationCoverageMode;
};

export async function captureMutationCampaigns(
    modules: MutationModuleUrls,
    requests: readonly AccuracyRequest[]
): Promise<readonly CampaignEvidence[]> {
    const output = await executeMutationScript(
        script,
        [ accuracyUrl.href, JSON.stringify([ modules, requests ]) ],
        process.cwd()
    );
    return z.array(campaignEvidenceSchema).length(requests.length).parse(JSON.parse(output));
}

export async function verifyMutationAccuracy(
    modules: MutationModuleUrls,
    mode: MutationMode,
    seed: string,
    coverageModes: readonly MutationCoverageMode[]
): Promise<readonly CampaignEvidence[]> {
    const evidence: CampaignEvidence[] = [];
    for (const coverage of coverageModes) {
        evidence.push(...await captureMutationCampaigns(modules, [ { mode, seed, coverage } ]));
    }
    compareMutationCampaigns(evidence);
    return evidence;
}
