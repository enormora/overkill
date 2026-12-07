import type { defineTestFamily, TestFamily } from '../../../packages/engine/engine.entry-point.ts';
import type { normalizeConfig, RunOrchestrator } from '../../../packages/run/run.entry-point.ts';
import {
    integrationFixturePath,
    integrationFixtureUrl,
    integrationSdkEntryPoint
} from '../../../test-support/integration-sdk-build.ts';

function resolveFamilyFixtureSource(name: string): string {
    return `source/integration-tests/runtime/fixtures/${name}.ts`;
}

export function resolveFamilyFixturePath(name: string): string {
    return integrationFixturePath(resolveFamilyFixtureSource(name));
}

export function resolveFamilyFixtureUrl(name: string): URL {
    return integrationFixtureUrl(resolveFamilyFixtureSource(name));
}

export async function loadFamilyFixture(name: string): Promise<TestFamily<null>> {
    const { family } = await import(resolveFamilyFixtureUrl(name).href) as { readonly family: TestFamily<null>; };
    return family;
}

const engineSdk = integrationSdkEntryPoint('engine/engine.entry-point');
const runSdk = integrationSdkEntryPoint('run/run.entry-point');
export const familyFixtureEngineUrl = engineSdk.href;
const engine = await import(familyFixtureEngineUrl) as { readonly defineTestFamily: typeof defineTestFamily; };
const runner = await import(runSdk.href) as {
    readonly orchestrator: RunOrchestrator;
    readonly normalizeConfig: typeof normalizeConfig;
};
export const defineFamilyFixture = engine.defineTestFamily;
export const importedFamilyRunner = runner.orchestrator;
export const normalizeImportedFamilyConfig = runner.normalizeConfig;
