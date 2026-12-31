import { packageVersion } from '../package-version.ts';
import type { LoadedPlaywright } from './browser-provisioning.ts';

export async function loadInstalledPlaywright(): Promise<LoadedPlaywright> {
    const library = await import('playwright-core');
    const installed = await packageVersion(import.meta.resolve('playwright-core'));
    return { library, version: installed?.version ?? null };
}
