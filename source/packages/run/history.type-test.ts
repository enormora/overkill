import type { IsEqual } from 'type-fest';
import { types } from '@overkill-dev/type-test';
import type {
    compareRuns,
    createHistory,
    CompareRunsRequest,
    RunComparison,
    History,
    HistoryOptions,
    HistoryScope,
    HistoryClearRequest
} from './run.entry-point.ts';
import type { Config } from './config.entry-point.ts';

export const testNode = types.table({
    title: 'Run history records',
    cases: [
        {
            title: 'compares two explicit retained run IDs',
            assertions: [
                types.equal<
                    IsEqual<typeof compareRuns, (request: CompareRunsRequest) => Promise<RunComparison>>,
                    true
                >()
            ]
        },
        {
            title: 'lists checkout or project history through the typed service',
            assertions: [ types.equal<IsEqual<Parameters<History['list']>[0], HistoryScope | undefined>, true>() ]
        },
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
