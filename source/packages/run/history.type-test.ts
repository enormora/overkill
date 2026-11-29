import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import type { createHistory, History, HistoryOptions, HistoryClearRequest } from './run.entry-point.ts';
import type { Config } from './config.entry-point.ts';

export const testNode = types.table({
    title: 'Run history records',
    cases: [
        {
            title: 'accepts project history retention settings',
            assertions: [
                types.equal<
                    [{
                        readonly history: {
                            readonly detailedRunLimit: number;
                            readonly successfulArtifactRunLimit: number;
                            readonly failingArtifactRetentionDays: number;
                        };
                    }] extends [Config] ? true : false,
                    true
                >()
            ]
        },
        {
            title: 'exports a typed service requiring explicit confirmation for clear',
            assertions: [
                types.equal<IsEqual<typeof createHistory, (options: HistoryOptions) => History>, true>(),
                types.equal<IsEqual<HistoryClearRequest, { readonly confirmed: true; }>, true>(),
                types.equal<IsEqual<Parameters<History['prune']>[0], { readonly dryRun: boolean; }>, true>()
            ]
        }
    ]
});
