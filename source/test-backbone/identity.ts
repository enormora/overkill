import type { Except, Merge } from 'type-fest';

// eslint-disable-next-line sonarjs/redundant-type-aliases -- The public family contract names serialized IDs.
export type TestFamilyId = string;

export type TestId = {
    readonly file: string | null;
    readonly suite: readonly string[];
    readonly title: string;
};

export type CaseId = TestId & {
    readonly params: string | null;
};

export type RuntimeDimensions = Readonly<Record<string, string>>;
export type RuntimeScenarioBindings = Readonly<Record<string, string>>;

export type BodyTarget = 'browser-document' | 'host';

export type RuntimeId = {
    readonly bodyTarget: BodyTarget | null;
    readonly dimensions: RuntimeDimensions;
    readonly name: string;
    readonly scenarios: RuntimeScenarioBindings;
    readonly variantId: string | null;
};

export type WorkloadId = {
    readonly name: string;
    readonly params: Readonly<Record<string, string>>;
};

export type WorkId = {
    readonly case: CaseId;
    readonly runtimes: readonly RuntimeId[];
    readonly workload: WorkloadId | null;
    readonly familyVariant: { readonly family: TestFamilyId; readonly key: string; } | null;
};

export function createCaseId(
    file: string | null,
    suite: readonly string[],
    title: string,
    params: string | null
): CaseId {
    return {
        file,
        params,
        suite,
        title
    };
}

export function caseIdentityKey(caseId: CaseId): string {
    return JSON.stringify([ caseId.file, caseId.suite, caseId.title, caseId.params ]);
}

function orderedRecordEntries(record: Readonly<Record<string, string>>): readonly [string, string][] {
    return Object.entries(record).toSorted(function compareKeys([ left ], [ right ]) {
        return left.localeCompare(right);
    });
}

function runtimeIdentityShape(runtime: RuntimeId): unknown {
    const shape = [
        runtime.name,
        runtime.variantId,
        orderedRecordEntries(runtime.dimensions),
        orderedRecordEntries(runtime.scenarios)
    ];
    return runtime.bodyTarget === 'browser-document' ? [ ...shape, runtime.bodyTarget ] : shape;
}

function runtimeIdentitiesShape(runtimes: readonly RuntimeId[]): unknown {
    return runtimes.map(runtimeIdentityShape);
}

function workloadIdentityShape(workload: WorkloadId | null): unknown {
    if (workload === null) {
        return null;
    }

    return [
        workload.name,
        orderedRecordEntries(workload.params)
    ];
}

export function runtimeIdentityKey(runtime: RuntimeId): string {
    return JSON.stringify(runtimeIdentityShape(runtime));
}

export function runtimeIdentitiesKey(runtimes: readonly RuntimeId[]): string {
    return JSON.stringify(runtimeIdentitiesShape(runtimes));
}

export function workIdentityKey(work: WorkId): string {
    if (Object.hasOwn(work, 'familyVariant') && work.familyVariant !== null) {
        return JSON.stringify([
            'family',
            work.familyVariant.family,
            work.familyVariant.key,
            workIdentityKey({ ...work, familyVariant: null })
        ]);
    }
    if (work.runtimes.length === 0 && work.workload === null) {
        return caseIdentityKey(work.case);
    }

    return JSON.stringify([
        caseIdentityKey(work.case),
        runtimeIdentitiesShape(work.runtimes),
        workloadIdentityShape(work.workload)
    ]);
}

export function createDefaultWorkId(testCase: CaseId): WorkId {
    return {
        case: testCase,
        familyVariant: null,
        runtimes: [],
        workload: null
    };
}

export function formatCaseLabel(caseId: TestId): string {
    const titlePath = [ ...caseId.suite, caseId.title ].join(' > ');
    return caseId.file === null || caseId.file === '' ? titlePath : `${caseId.file}: ${titlePath}`;
}

export function describeCaseProblem(caseId: TestId, problem: string): string {
    return `${formatCaseLabel(caseId)}: ${problem}`;
}

export function formatCaseId(caseId: CaseId): string {
    const originPath = formatCaseLabel(caseId);
    if (caseId.params === null) {
        return originPath;
    }

    return `${originPath} [${caseId.params}]`;
}
export type AttemptId = {
    readonly index: number;
};

type RuntimeIdentityProjection = Except<RuntimeId, 'bodyTarget'> | RuntimeId;

export function runtimeIdentityProjections(runtimes: readonly RuntimeId[]): readonly RuntimeIdentityProjection[] {
    return runtimes.map(function projectRuntime(runtime) {
        const { bodyTarget, ...neutral } = runtime;
        return bodyTarget === 'browser-document' ? runtime : neutral;
    });
}

type WithProjectedRuntimes<Identity extends { readonly runtimes: unknown; }> = Merge<
    Identity,
    { readonly runtimes: readonly RuntimeIdentityProjection[]; }
>;
export type IdentityProjection<
    Identity extends { readonly familyVariant: unknown; readonly runtimes: unknown; }
> = Except<WithProjectedRuntimes<Identity>, 'familyVariant'> | WithProjectedRuntimes<Identity>;

export function workIdentityProjection(work: WorkId): IdentityProjection<WorkId> {
    const projected = { ...work, runtimes: runtimeIdentityProjections(work.runtimes) };
    const { familyVariant, ...neutral } = projected;
    return familyVariant === null ? neutral : projected;
}
