import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import type { BaselineEntry } from '../baselines/baselines.entry-point.ts';
import type {
    orchestrator,
    BaselineCommand,
    BaselineListCommand,
    RunInvocationOptions,
    RunInvocationTimingOptions,
    BaselineRunResult,
    BaselineAdapterDefinition,
    BaselinePayload,
    OrdinaryBaselineAdapter,
    StoredOrdinaryBaseline,
    defineBaselineAdapter
} from './run.entry-point.ts';

type Observation = { readonly count: number; };
type Proposal = readonly number[];
type BaselineOperation = (
    command: BaselineCommand,
    options: RunInvocationOptions | RunInvocationTimingOptions
) => Promise<BaselineRunResult>;
type BaselineListOperation = (
    command: BaselineListCommand
) => Promise<readonly BaselineEntry<StoredOrdinaryBaseline>[]>;
type AdapterFactory = (definition: BaselineAdapterDefinition<Observation, number, Proposal>) => OrdinaryBaselineAdapter;

export const testNode = types.table({
    title: 'ordinary baseline API',
    cases: [
        {
            title: 'uses explicit verbs and disk-only list commands',
            assertions: [
                types.equal<IsEqual<typeof orchestrator.baseline.update, BaselineOperation>, true>(),
                types.equal<
                    IsEqual<ReturnType<typeof orchestrator.baseline.update>, Promise<BaselineRunResult>>,
                    true
                >(),
                types.equal<IsEqual<typeof orchestrator.baseline.list, BaselineListOperation>, true>(),
                types.equal<
                    IsEqual<
                        Awaited<ReturnType<typeof orchestrator.baseline.list>>,
                        readonly BaselineEntry<StoredOrdinaryBaseline>[]
                    >,
                    true
                >(),
                types.equal<Extract<keyof BaselineCommand['request'], 'baselineUpdateMode'>, never>()
            ]
        },
        {
            title: 'preserves typed observation, comparison, proposal, and codec boundaries',
            assertions: [
                types.equal<
                    IsEqual<
                        Parameters<BaselineAdapterDefinition<Observation, number, Proposal>['toComparisonValue']>[0],
                        Observation
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        Parameters<BaselineAdapterDefinition<Observation, number, Proposal>['encode']>[0],
                        Proposal
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        Parameters<BaselineAdapterDefinition<Observation, number, Proposal>['decode']>[0],
                        BaselinePayload
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<typeof defineBaselineAdapter<Observation, number, Proposal>, AdapterFactory>,
                    true
                >()
            ]
        }
    ]
});
