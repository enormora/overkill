import type { IsEqual } from 'type-fest';
import { types } from '@overkill-dev/type-test';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import type { CaseId, FamilyRunFacts, ImplementationCatalog } from '../engine/engine.entry-point.ts';
import type {
    inspectRun,
    inspectCaseHistory,
    CoveragePolicy,
    BenchmarkPlacementFacts,
    RunFacts,
    SerializedValue,
    RunSelection,
    RunRecord,
    RunOrigin,
    CompactRunRecord,
    CompactRunResult,
    SingleRunRecord,
    RunRecordRequest,
    RunRecordResult,
    MergedRunRecord,
    InspectRunRequest,
    RunInspection,
    RunInspectionEntry,
    CaseHistoryInspection,
    InspectCaseHistoryRequest
} from './run.entry-point.ts';

type RunFactsKeys = readonly [
    'adapter',
    'benchmarkHost',
    'benchmarkPlacement',
    'benchmarkCalibration',
    'benchmarkNormalization',
    'cases',
    'coveragePolicy',
    'diagnosticVolume',
    'durationHistory',
    'environment',
    'execution',
    'family',
    'implementations',
    'loader',
    'reproducibility'
];

type SupportedRecordVersion = 1 | 2 | 3;
type VersionedFacts = CompactRunRecord['facts'] | MergedRunRecord['facts'] | RunFacts | null;

export const testNode = types.table({
    title: 'Run recording and replay metadata',
    cases: [
        {
            title: 'inspects an exact case identity with availability on each retained observation',
            assertions: [
                types.equal<
                    IsEqual<Pick<InspectCaseHistoryRequest, 'caseId' | 'runtimeStateDir'>, {
                        readonly runtimeStateDir: string;
                        readonly caseId: CaseId;
                    }>,
                    true
                >(),
                types.equal<
                    IsEqual<
                        typeof inspectCaseHistory,
                        (request: InspectCaseHistoryRequest) => Promise<CaseHistoryInspection>
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        Extract<
                            CaseHistoryInspection,
                            { readonly kind: 'recorded'; }
                        >['observations'][number]['detailAvailability'],
                        'available' | 'not-recorded' | 'pruned' | 'unavailable'
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        Extract<CaseHistoryInspection, { readonly kind: 'unavailable'; }>,
                        { readonly kind: 'unavailable'; readonly caseId: CaseId; }
                    >,
                    true
                >()
            ]
        },
        {
            title: 'exposes a typed inspection view for retained run IDs',
            assertions: [
                types.equal<IsEqual<typeof inspectRun, (request: InspectRunRequest) => Promise<RunInspection>>, true>(),
                types.equal<
                    IsEqual<
                        Exclude<RunInspection, { readonly kind: 'unavailable'; }>['entries'],
                        readonly RunInspectionEntry[]
                    >,
                    true
                >()
            ]
        },
        {
            title: 'preserves implementation and family facts in supported records',
            assertions: [
                types.equal<IsEqual<RunFacts['family'], FamilyRunFacts>, true>(),
                types.equal<IsEqual<RunFacts['implementations'], ImplementationCatalog | null>, true>(),
                types.equal<IsEqual<RunRecord['version'], SupportedRecordVersion>, true>(),
                types.equal<IsEqual<RunRecord['facts'], VersionedFacts>, true>(),
                types.equal<IsEqual<SingleRunRecord['facts'], RunFacts | null>, true>(),
                types.equal<IsEqual<SingleRunRecord['origin'], RunOrigin | null>, true>()
            ]
        },
        {
            title: 'preserves merged record contracts',
            assertions: [
                types.equal<IsEqual<MergedRunRecord['version'], SupportedRecordVersion>, true>(),
                types.equal<IsEqual<MergedRunRecord['facts']['family'], FamilyRunFacts | null>, true>(),
                types.equal<IsEqual<MergedRunRecord['origins'], readonly RunOrigin[]>, true>()
            ]
        },
        {
            title: 'exposes serializable run facts with case annotations and controls',
            assertions: [
                types.equal<IsEqual<keyof RunFacts, RunFactsKeys[number]>, true>(),
                types.equal<IsEqual<RunFacts['cases'][number]['annotations'], SerializedValue>, true>(),
                types.equal<IsEqual<RunFacts['cases'][number]['controls'], SerializedValue>, true>(),
                types.equal<IsEqual<RunFacts['reproducibility']['selection'], RunSelection>, true>(),
                types.equal<IsAssignable<RunFacts, Readonly<Record<string, unknown>>>, true>()
            ]
        },
        {
            title: 'exposes JSON-safe coverage run records with explicit absent facts and metadata',
            assertions: [
                types.equal<IsEqual<RunFacts['benchmarkPlacement'], BenchmarkPlacementFacts | null>, true>(),
                types.equal<IsEqual<RunFacts['coveragePolicy'], CoveragePolicy | null>, true>(),
                types.equal<IsEqual<RunRecordRequest['seed'], { readonly value: string; }>, true>(),
                types.equal<NonNullable<RunRecord['versions']>['engine'], string | null>(),
                types.equal<
                    IsEqual<
                        RunRecordResult['resourceVersions'][number],
                        {
                            readonly resource: string;
                            readonly components: readonly { readonly name: string; readonly version: string | null; }[];
                        }
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        Extract<RunRecord, { readonly status: 'completed'; }>['result'],
                        CompactRunResult | RunRecordResult
                    >,
                    true
                >(),
                types.equal<IsEqual<RunRecordResult['runnerErrors'][number]['cause'], SerializedValue>, true>()
            ]
        }
    ]
});
