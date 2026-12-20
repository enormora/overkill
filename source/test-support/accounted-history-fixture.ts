import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultHistoryPolicy } from '../config/history-policy.ts';
import { createNodeHistoryStorage } from '../run/node-history-storage.ts';
import type { HistoryStorage } from '../run/history-storage-types.ts';
import { completedHistoryRecord } from './history-record-fixture.ts';

export function historyEvidence(directory: string): HistoryStorage {
    return createNodeHistoryStorage(directory, defaultHistoryPolicy);
}

export async function prepareAccountedRuns(cwd: string): Promise<string> {
    const now = new Date();
    const record = { ...completedHistoryRecord('completed'), startedAt: now.toISOString() };
    const runtimeStateDir = path.join(cwd, '.overkill');
    const storage = createNodeHistoryStorage(runtimeStateDir, { ...defaultHistoryPolicy, detailedRunLimit: 0 });
    await writeFile(
        path.join(cwd, 'overkill.config.js'),
        'export const config = { history: { detailedRunLimit: 0 } };'
    );
    await storage.write(path.join(runtimeStateDir, 'runs', 'completed.json'), JSON.stringify(record));
    await storage.write(
        path.join(runtimeStateDir, 'runs', 'interrupted.json'),
        JSON.stringify({ ...record, id: 'interrupted', status: 'interrupted', result: null })
    );
    return record.startedAt;
}
