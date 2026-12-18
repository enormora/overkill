import { packageVersion } from '../package-version.ts';
import { bindReplayModule } from './replay-module.ts';
import { invalidRequest } from './run-errors.ts';
import type { ReplayRunRecord } from './replay-record-types.ts';

async function verifyEngineVersion(url: string, version: string | null): Promise<void> {
    if (version === null) {
        return;
    }
    const installed = await packageVersion(url);
    if (installed?.version !== version) {
        invalidRequest('Recorded engine version is unavailable in the selected project.');
    }
}

export async function bindReplayEngine(record: ReplayRunRecord, root: string): Promise<ReplayRunRecord['engine']> {
    const { engine, historicalProjectRoot } = record;
    if (engine.kind === 'default') {
        return engine;
    }
    const moduleUrl = await bindReplayModule(engine.moduleUrl, { original: historicalProjectRoot, current: root });
    await verifyEngineVersion(moduleUrl, record.versions.engine);
    return { ...engine, moduleUrl };
}
