import { integrationSdkEntryPoint } from '../../../test-support/integration-sdk-build.ts';

function fixtureModuleUrl(moduleName: string): string {
    return integrationSdkEntryPoint(moduleName).href;
}

export const adapterUrl = fixtureModuleUrl('stryker-runner/stryker-runner.entry-point');
export const engineUrl = fixtureModuleUrl('engine/engine.entry-point');
export const configUrl = fixtureModuleUrl('run/config.entry-point');
export const runUrl = fixtureModuleUrl('run/run.entry-point');
