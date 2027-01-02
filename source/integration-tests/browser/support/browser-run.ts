import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IntegrationProfileConfig } from '../../../config/types.ts';
import type { RunResult } from '../../../packages/engine/engine.entry-point.ts';
import { orchestrator } from '../../../run/run-orchestrator.entry-point.ts';
import { all, runtimeVariant, title } from '../../../run/run-selection-filters.ts';
import {
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest,
    isolatedRunStateDirectory
} from '../../../test-support/run-command-factory.ts';

export type BrowserCaseSelection = {
    readonly file: URL;
    readonly engine: string;
    readonly caseTitle: string;
    readonly retries: IntegrationProfileConfig['retries'];
    readonly hardMilliseconds: number;
};

const cleanupMilliseconds = 1000;

export async function runBrowserCases(selection: BrowserCaseSelection): Promise<RunResult> {
    const { file, engine, caseTitle, retries, hardMilliseconds } = selection;
    const path = relative(process.cwd(), fileURLToPath(file));
    const filter = all([ runtimeVariant('browser', engine), title(caseTitle) ]);
    return await orchestrator.run({
        config: defaultRunConfig({
            profiles: {
                browser: {
                    ...defaultIntegrationProfile({
                        execution: { processModel: 'worker-pool', scheduling: 'serial', maxWorkers: 1 },
                        files: { include: [ path ], exclude: [] },
                        timeouts: {
                            collectionMilliseconds: 30_000,
                            softMilliseconds: hardMilliseconds - cleanupMilliseconds,
                            hardMilliseconds
                        }
                    }),
                    retries
                }
            },
            runtimeStateDir: isolatedRunStateDirectory()
        }),
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({
            profile: 'browser',
            paths: [ path ],
            order: 'plan',
            selection: { kind: 'filter', filter },
            workers: 1
        })
    });
}
