import { isDeepStrictEqual } from 'node:util';
import { canonicalJson } from '../canonical-identity.ts';
import { runtimeIdentityKey, workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import type { MergeRunFacts, RunRecordResult, RunRecordVersions } from './run-record-types.ts';

function identitySet<Value>(values: readonly Value[], key: (value: Value) => string): readonly Value[] {
    const entries = new Map(values.map(function byIdentity(value) {
        return [ key(value), value ] as const;
    }));
    return Array
        .from(entries)
        .toSorted(function byKey([ left ], [ right ]) {
            const order = left.localeCompare(right, 'en');
            return order === 0 ? Number(left > right) - Number(left < right) : order;
        })
        .map(function value([ , identity ]) {
            return identity;
        });
}

type RecordedResult = DetailedInspectionRecord & { readonly result: RunRecordResult; };
type Execution = MergeRunFacts['execution'];
type Worker = Extract<Execution, { readonly processModel: 'worker-pool'; }>;
type WorkerPolicy = 'assignmentPolicy' | 'dispatchPolicy' | 'hedging' | 'hostProcess';
type WorkerPlacement = 'workDistribution' | 'workerCount' | 'workerLifecycle';
type WorkerConditions = Pick<Worker, WorkerPlacement | WorkerPolicy>;
type ProcessConditions = 'maxConcurrency' | 'order' | 'processModel' | 'scheduling';
type ExecutionPolicy = 'baselineUpdateMode' | 'processUsagePolicy' | 'retries' | 'timeoutPolicy';
type ExecutionConditions = Pick<Execution, ExecutionPolicy | ProcessConditions> & {
    readonly worker: WorkerConditions | null;
};

type ConditionValues = {
    readonly profile: string;
    readonly family: string;
    readonly familyVersion: string;
    readonly selection: MergeRunFacts['reproducibility']['selection'];
    readonly selectedIdentities: readonly WorkId[];
    readonly shard: MergeRunFacts['reproducibility']['shard'];
    readonly runtimes: WorkId['runtimes'];
    readonly resourceVersions: RunRecordResult['resourceVersions'];
    readonly workloads: readonly NonNullable<WorkId['workload']>[];
    readonly seed: string;
    readonly execution: ExecutionConditions;
    readonly loader: MergeRunFacts['loader'];
    readonly environment: MergeRunFacts['environment']['node'];
    readonly versions: Pick<RunRecordVersions, 'engine' | 'packages'>;
    readonly benchmark: Pick<MergeRunFacts, 'benchmarkCalibration' | 'benchmarkNormalization' | 'benchmarkPlacement'>;
};
type ConditionField = keyof ConditionValues;
type RecordedConditions<Fields extends ConditionField> = {
    readonly [Field in Fields]: ConditionValues[Field] | null;
};

function executionConditions(execution: Execution | null): ExecutionConditions | null {
    if (execution === null) {
        return null;
    }
    const worker = execution.processModel === 'worker-pool'
        ? {
            assignmentPolicy: execution.assignmentPolicy,
            dispatchPolicy: execution.dispatchPolicy,
            hedging: execution.hedging,
            hostProcess: execution.hostProcess,
            workerCount: execution.workerCount,
            workerLifecycle: execution.workerLifecycle,
            workDistribution: execution.workDistribution
        }
        : null;
    return {
        processModel: execution.processModel,
        scheduling: execution.scheduling,
        maxConcurrency: execution.maxConcurrency,
        order: execution.order,
        retries: execution.retries,
        timeoutPolicy: execution.timeoutPolicy,
        baselineUpdateMode: execution.baselineUpdateMode,
        processUsagePolicy: execution.processUsagePolicy,
        worker
    };
}

type SelectionField = 'profile' | 'seed' | 'selectedIdentities' | 'selection' | 'shard';
type RecordedRequest = RecordedConditions<'profile' | 'selection' | 'shard'>;
function requestConditions(request: RecordedRequest | null, seed: string | null): RecordedConditions<SelectionField> {
    const selection = request ?? { profile: null, selection: null, shard: null };
    return { ...selection, selectedIdentities: null, seed };
}

function selectionConditions(record: RecordedResult): RecordedConditions<SelectionField> {
    const { facts } = record;
    if (facts === null) {
        return record.kind === 'single'
            ? requestConditions(record.request, record.seed)
            : requestConditions(null, null);
    }
    const { selectedIdentities, selection, shard, seed } = facts.reproducibility;
    return {
        profile: facts.execution.profile,
        selection,
        selectedIdentities: selectedIdentities === null ? null : identitySet(selectedIdentities, workIdentityKey),
        shard,
        seed
    };
}

type WorkField = 'resourceVersions' | 'runtimes' | 'workloads';
function workload(work: WorkId): readonly NonNullable<WorkId['workload']>[] {
    return work.workload === null ? [] : [ work.workload ];
}

function reportedVersions(
    versions: RunRecordResult['resourceVersions'],
    work: readonly WorkId[]
): RunRecordResult['resourceVersions'] | null {
    const usedRuntime = work.some(function selectsRuntime(identity) {
        return identity.runtimes.length > 0;
    });
    return usedRuntime && versions.length === 0 ? null : identitySet(versions, canonicalJson);
}

function workConditions(record: RecordedResult): RecordedConditions<WorkField> {
    const work = [
        ...record.identities,
        ...record.result.perTest.map(function identity(test) {
            return test.workId;
        })
    ];
    if (record.facts === null && work.length === 0) {
        return { runtimes: null, workloads: null, resourceVersions: null };
    }
    return {
        resourceVersions: reportedVersions(record.result.resourceVersions, work),
        runtimes: identitySet(
            work.flatMap(function runtimeBindings(identity) {
                return identity.runtimes;
            }),
            runtimeIdentityKey
        ),
        workloads: identitySet(work.flatMap(workload), canonicalJson)
    };
}

type FamilyField = 'benchmark' | 'family' | 'familyVersion';
function familyConditions(facts: RecordedResult['facts']): RecordedConditions<FamilyField> {
    if (facts === null) {
        return { family: null, familyVersion: null, benchmark: null };
    }
    const family = facts.execution.testFamily;
    return {
        family,
        familyVersion: facts.family?.version ?? null,
        benchmark: family === 'benchmark'
            ? {
                benchmarkPlacement: facts.benchmarkPlacement,
                benchmarkCalibration: facts.benchmarkCalibration,
                benchmarkNormalization: facts.benchmarkNormalization
            }
            : null
    };
}

function singleRunTools(record: RecordedResult): RecordedConditions<'environment' | 'loader'> {
    return record.kind === 'single'
        ? { loader: record.loader, environment: record.environment?.node ?? null }
        : { loader: null, environment: null };
}

function toolingConditions(record: RecordedResult): RecordedConditions<'environment' | 'loader' | 'versions'> {
    const { facts, versions } = record;
    const tools = facts === null ? singleRunTools(record) : {
        loader: facts.loader,
        environment: facts.environment.node
    };
    return { ...tools, versions: versions === null ? null : { engine: versions.engine, packages: versions.packages } };
}

function recordedConditions(record: RecordedResult): RecordedConditions<ConditionField> {
    return {
        ...selectionConditions(record),
        ...workConditions(record),
        ...familyConditions(record.facts),
        ...toolingConditions(record),
        execution: executionConditions(record.facts?.execution ?? null)
    };
}

type ChangedCondition<Field extends ConditionField> = {
    readonly field: Field;
    readonly kind: 'changed';
    readonly before: ConditionValues[Field];
    readonly after: ConditionValues[Field];
};
type UnknownCondition<Field extends ConditionField> = {
    readonly field: Field;
    readonly kind: 'unknown';
    readonly before: ConditionValues[Field] | null;
    readonly after: ConditionValues[Field] | null;
};
type ConditionDifference<Field extends ConditionField> = ChangedCondition<Field> | UnknownCondition<Field>;

export type RunConditionDifference = {
    [Field in ConditionField]: ConditionDifference<Field>;
}[ConditionField];

export function compareRecordedConditions(
    before: RecordedResult,
    after: RecordedResult
): readonly RunConditionDifference[] {
    const left = recordedConditions(before);
    const right = recordedConditions(after);
    function compare<Field extends ConditionField>(field: Field): readonly ConditionDifference<Field>[] {
        const previous = left[field];
        const current = right[field];
        if (previous === null || current === null) {
            return [ { field, kind: 'unknown', before: previous, after: current } ];
        }
        return isDeepStrictEqual(previous, current)
            ? []
            : [ { field, kind: 'changed', before: previous, after: current } ];
    }
    return [
        ...compare('profile'),
        ...compare('family'),
        ...compare('familyVersion'),
        ...compare('selection'),
        ...compare('selectedIdentities'),
        ...compare('shard'),
        ...compare('runtimes'),
        ...compare('resourceVersions'),
        ...compare('workloads'),
        ...compare('seed'),
        ...compare('execution'),
        ...compare('loader'),
        ...compare('environment'),
        ...compare('versions'),
        ...left.family === 'benchmark' || right.family === 'benchmark' ? compare('benchmark') : []
    ];
}
