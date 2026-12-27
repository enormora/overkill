import type { BenchmarkProfilePass } from '../engine/benchmark-profiling.ts';
import type {
    BenchmarkProfileConfig,
    HostProcess,
    IntegrationProfileConfig,
    MaxConcurrency,
    ProcessBudgets,
    Scheduling
} from '../config/types.ts';
import type { AttachmentEndpoint } from './attachment-protocol.ts';
import type { DefinitionLocationCapture } from './definition-location-capture.ts';
import type {
    FrozenFamilyDefinition,
    ReplayWire,
    RunFacts,
    RunCommand,
    RunCollectionRoot,
    RunTestFamily
} from './run-types.ts';
import type { SnapshotRun } from './snapshot-wire.ts';

type RunEngineSelection = RunCommand['engine'];

export type WorkerPoolCommand = {
    readonly implementations: RunFacts['implementations'];
    readonly implementationContext: { readonly projectRoot: string; };
    readonly propertyPolicy: RunFacts['execution']['propertyPolicy'];
    readonly snapshots: SnapshotRun | null;
    readonly capture: RunCommand['request']['capture'];
    readonly replay: ReplayWire | null;
    readonly seed: string;
    readonly benchmarkProfilePass?: BenchmarkProfilePass | undefined;
    readonly benchmarkNormalization: RunFacts['benchmarkNormalization'];
    readonly benchmarkGarbageCollection: BenchmarkProfileConfig['garbageCollection'] | null;
    readonly attachmentEndpoint: AttachmentEndpoint | null;
    readonly debug: RunFacts['execution']['debug'];
    readonly failureArtifacts: RunFacts['execution']['failureArtifacts'];
    readonly retryPolicy: IntegrationProfileConfig['retries'];
    readonly collectionTimeoutMilliseconds: number;
    readonly cwd: string;
    readonly definitionLocationCapture: DefinitionLocationCapture;
    readonly engine: Exclude<RunEngineSelection, { readonly kind: 'instance'; }>;
    readonly hardTimeoutMilliseconds: number;
    readonly hostProcess: HostProcess;
    readonly maxConcurrency: MaxConcurrency;
    readonly paths: readonly string[];
    readonly processBudgets: ProcessBudgets;
    readonly processUsageSamplingIntervalMilliseconds: number;
    readonly root: RunCollectionRoot;
    readonly scheduling: Scheduling;
    readonly family: FrozenFamilyDefinition | null;
    readonly testFamily: RunTestFamily;
    readonly timeoutMilliseconds: number;
    readonly workerLifecycle: 'fresh-worker-per-unit' | 'reuse';
};
