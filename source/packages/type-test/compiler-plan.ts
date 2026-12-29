import type { JsonValue, ReadonlyDeep } from 'type-fest';
import { parseAdapterFacts } from '../../config/adapter-facts.ts';
import { packageVersion, type PackageVersion } from '../../package-version.ts';
import {
    createRunResult,
    workIdentityKey,
    type RuntimeId,
    type WorkloadId,
    type FamilyPreparationInput,
    type TestPlan
} from '../engine/engine.entry-point.ts';
import {
    checkCompilerCancellation,
    loadProject,
    collectVerifiedProject,
    originalProjectFacts,
    type FrozenProject
} from './frozen-project.ts';
import { collectProject, type CompilerCheck } from './native-execution.ts';
import { nativeCheckResult } from './native-results.ts';
import { typeTestSettingsSchema, type TypeTestSettings } from './profile-settings.ts';
import {
    typeTestLeakDiagnostics,
    type CheckerPreparation,
    type CollectedCheckerRun,
    type CheckerExecution
} from './checker-plan.ts';

const microsecondsPerMillisecond = 1000;
type CompilerPlan = {
    readonly discoveredCases: TestPlan['discoveredCases'];
    readonly cases: ReadonlyMap<string, TestPlan['cases'][number]>;
    readonly project: FrozenProject;
    readonly versions: {
        readonly adapter: PackageVersion | null;
    };
};
function frozenRuntimeIdentity(runtime: RuntimeId): RuntimeId {
    return Object.freeze({
        ...runtime,
        dimensions: Object.freeze({ ...runtime.dimensions }),
        scenarios: Object.freeze({ ...runtime.scenarios })
    });
}

function frozenWorkloadIdentity(workload: WorkloadId | null): WorkloadId | null {
    return workload === null ? null : Object.freeze({ ...workload, params: Object.freeze({ ...workload.params }) });
}

function compilerVariant(testCase: TestPlan['cases'][number], version: string): TestPlan['cases'][number] {
    const id = Object.freeze({ ...testCase.id, suite: Object.freeze(Array.from(testCase.id.suite)) });
    const contents = {
        ...testCase,
        id,
        annotations: Object.freeze({
            ownership: Object.freeze(Array.from(testCase.annotations.ownership)),
            tags: Object.freeze(Array.from(testCase.annotations.tags))
        }),
        controls: Object.freeze({ ...testCase.controls }),
        workId: Object.freeze({
            ...testCase.workId,
            case: id,
            runtimes: Object.freeze(testCase.workId.runtimes.map(frozenRuntimeIdentity)),
            workload: frozenWorkloadIdentity(testCase.workId.workload),
            familyVariant: Object.freeze({ family: '@overkill-dev/type-test', key: `typescript@${version}` })
        })
    };
    return Object.freeze(contents);
}

function frozenTestPlan(plan: TestPlan): TestPlan {
    Object.freeze(plan.cases);
    Object.freeze(plan.discoveredCases);
    return Object.freeze(plan);
}

function expandCompilerWork(
    plan: TestPlan,
    version: string,
    expand: FamilyVariantExpander | null
): TestPlan {
    if (expand !== null) {
        return expand([ { key: `typescript@${version}`, facts: { version } } ]);
    }
    const variants = new Map<string, TestPlan['cases'][number]>();
    function expandCase(testCase: TestPlan['cases'][number]): TestPlan['cases'][number] {
        const key = workIdentityKey(testCase.workId);
        const existing = variants.get(key);
        if (existing !== undefined) {
            return existing;
        }
        const variant = compilerVariant(testCase, version);
        variants.set(key, variant);
        return variant;
    }
    const [ first, ...cases ] = plan.cases;
    const [ firstDiscovered, ...discovered ] = plan.discoveredCases;
    return frozenTestPlan({
        ...plan,
        cases: [ expandCase(first), ...cases.map(expandCase) ],
        discoveredCases: [ expandCase(firstDiscovered), ...discovered.map(expandCase) ]
    });
}

type CompilerExecution = {
    readonly plan: TestPlan;
    readonly check: CompilerCheck;
    readonly planning: Readonly<Record<string, ReadonlyDeep<JsonValue>>>;
    readonly signal: AbortSignal;
};

export type CompilerValidationFailure = Pick<CompilerExecution, 'plan' | 'planning' | 'signal'> & {
    readonly error: unknown;
    readonly started: number;
};

export function failedCompilerExecution(input: CompilerValidationFailure): CheckerExecution {
    const { error, plan, planning, signal, started } = input;
    signal.throwIfAborted();
    const failure = error instanceof Error
        ? error
        : new Error('Type-test input validation failed.', { cause: error });
    return {
        result: nativeCheckResult({
            plan,
            assertionPlan: { modules: [], sites: [], issues: [] },
            checked: null,
            error: failure,
            started
        }),
        facts: parseAdapterFacts(planning)
    };
}

function completeCompilerExecution(
    input: CompilerExecution,
    execution: CheckerExecution,
    started: number
): CheckerExecution {
    const { plan, planning } = input;
    const completed = performance.now() * microsecondsPerMillisecond;
    return {
        result: createRunResult(plan, execution.result.perTest, execution.result.runnerErrors, {
            startedAtMicroseconds: started * microsecondsPerMillisecond,
            completedAtMicroseconds: completed,
            testExecutionWallTimeMicroseconds: completed - started * microsecondsPerMillisecond,
            leakDiagnostics: typeTestLeakDiagnostics,
            processUsage: null,
            planStatus: 'planned'
        }),
        facts: parseAdapterFacts({ ...planning, compilers: [ execution.facts ] })
    };
}

async function executeVerifiedCheck(check: CompilerCheck, signal: AbortSignal): Promise<CheckerExecution> {
    const savedValidations: (() => Promise<void>)[] = [];
    signal.throwIfAborted();
    await check.verify(signal);
    const execution = await check.check(signal, function remember(save) {
        savedValidations.push(save);
    });
    await checkCompilerCancellation(signal);
    await check.verify(signal);
    signal.throwIfAborted();
    await Promise.all(savedValidations.map(async function persist(save) {
        await save();
    }));
    return execution;
}

async function executeCompiler(input: CompilerExecution): Promise<CheckerExecution> {
    const { plan, check, planning, signal } = input;
    const started = performance.now();
    try {
        return completeCompilerExecution(input, await executeVerifiedCheck(check, signal), started);
    } catch (error: unknown) {
        return failedCompilerExecution({ plan, planning, signal, error, started });
    }
}

function assertFrozenSelection(input: CompilerPlan, selected: TestPlan): void {
    if (selected.discoveredCases !== input.discoveredCases) {
        throw new Error('Discovery does not match the frozen project.');
    }
    const seen = new Set<string>();
    for (const entry of selected.cases) {
        const key = workIdentityKey(entry.workId);
        if (seen.has(key)) {
            throw new Error('Duplicate selected compiler work identity.');
        }
        seen.add(key);
        if (input.cases.get(workIdentityKey(entry.workId)) !== entry) {
            throw new Error('Compiler work identity does not match the frozen project.');
        }
    }
}

async function collectCompilerPlan(
    input: CompilerPlan,
    selected: TestPlan,
    signal: AbortSignal
): Promise<CollectedCheckerRun> {
    assertFrozenSelection(input, selected);
    const check = await collectVerifiedProject(input.project, signal, async function collectAssertions() {
        return await collectProject(selected, input.project, signal);
    });
    await checkCompilerCancellation(signal);
    const planning = {
        version: 3,
        versions: input.versions,
        identities: selected.cases.map(function (testCase) {
            return testCase.workId;
        }),
        compilers: [ check.facts ]
    };
    return {
        facts: parseAdapterFacts(planning),
        async execute(checkSignal) {
            return await executeCompiler({ plan: selected, check, planning, signal: checkSignal });
        }
    };
}

type FamilyVariantExpander = FamilyPreparationInput<TypeTestSettings>['expandVariants'];

function freezeCompilerPlan(
    testPlan: TestPlan,
    project: FrozenProject,
    adapter: PackageVersion | null
): CompilerPlan {
    return {
        discoveredCases: testPlan.discoveredCases,
        cases: new Map(testPlan.cases.map(function (entry) {
            return [ workIdentityKey(entry.workId), entry ];
        })),
        project,
        versions: { adapter }
    };
}

function compilerPreparationFacts(project: FrozenProject): CheckerPreparation['facts'] {
    return parseAdapterFacts({
        compilers: [ {
            version: project.compiler.version,
            packageUrl: project.compiler.packageUrl,
            files: project.compiler.files,
            resolutions: project.compiler.resolutions,
            projectConfigPath: project.projectConfigPath,
            projectFingerprint: project.projectFingerprint,
            configuration: originalProjectFacts(project),
            inputs: project.inputFacts()
        } ]
    });
}

type CompilerPreparationContext = {
    readonly projectRoot: string;
    readonly signal: AbortSignal;
    readonly expandVariants: FamilyVariantExpander | null;
};

function retainCompilerPreparation(
    testPlan: TestPlan,
    input: CompilerPlan,
    ownership: AsyncDisposableStack
): CheckerPreparation {
    const facts = compilerPreparationFacts(input.project);
    const retained = ownership.move();
    return {
        testPlan,
        facts,
        async dispose() {
            await retained.disposeAsync();
        },
        async collect(selected, collectionSignal) {
            return await collectCompilerPlan(input, selected, collectionSignal);
        }
    };
}

function validateCaseControls(plan: TestPlan): void {
    for (const testCase of plan.cases) {
        if (
            testCase.execution.kind !== 'skip' && Object.values(testCase.controls).some(function configured(value) {
                return value !== null;
            })
        ) {
            throw new TypeError('Type-test cases do not support runtime execution controls.');
        }
    }
}

export async function prepare(
    plan: TestPlan,
    settings: unknown,
    context: CompilerPreparationContext
): Promise<CheckerPreparation> {
    const { projectRoot, signal, expandVariants } = context;
    const options = typeTestSettingsSchema.parse(settings);
    validateCaseControls(plan);
    const adapter = await packageVersion(import.meta.url);
    const project = await loadProject(options.projectConfigPath, projectRoot, signal);
    await using ownership = project.ownership;
    const testPlan = expandCompilerWork(plan, project.compiler.version, expandVariants);
    await checkCompilerCancellation(signal);
    const input = freezeCompilerPlan(testPlan, project, adapter);
    return retainCompilerPreparation(testPlan, input, ownership);
}
