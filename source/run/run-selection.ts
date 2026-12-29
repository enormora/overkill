import { hasAttachedResourceDescriptors } from '../test-backbone/test-body-resource-attachment.ts';
import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import { createCaseId, createDefaultWorkId, type CaseId, type WorkId } from '../test-backbone/identity.ts';
import { profileFamilyId, type RunOrder, type ProfileConfig } from '../config/types.ts';
import { assertCollectedPropertyPolicies, resolveTestPlanPropertyPolicy } from './property-collection.ts';
import type {
    ResolvedRun,
    RunRequest,
    RunSelection,
    CollectedRunCase,
    CollectedRunFile,
    CollectedRunPlan,
    RunSeed,
    RunTestFamily,
    RunFacts,
    ReplayWire,
    RunCommand
} from './run-types.ts';
import { noTestsCollected, RunCollectionError } from './run-errors.ts';
import { orderedRunItems } from './run-ordering.ts';
import { matchesRunFilter, any, all, caseId } from './run-selection-filters.ts';
import { createRandomRunSeed } from './run-seed.ts';

type TestPlan = Extract<ResolvedRun['plan'], { readonly kind: 'local'; }>['testPlan'];
type TestPlanCase = TestPlan['cases'][number];
type ResourceAttachedRunCase = { readonly resourceAttachments: TestPlanCase['resourceAttachments']; };
type ProfileControlledRunCase = { readonly controls: TestPlanCase['controls']; };

type SelectedRunCases<Case> = {
    readonly discoveredCases: NonEmptyReadonlyArray<Case>;
    readonly plannedCases: readonly Case[];
};

export type OrderedSeededTestPlan = {
    readonly seed: {
        readonly value: bigint;
    };
    readonly testPlan: TestPlan;
};
type CollectedCaseInput = {
    readonly file: string;
    readonly testCase: CollectedRunCase;
};

type PropertyReplaySelection = Extract<RunCommand, { readonly propertyReplay: unknown; }>['propertyReplay'];

export function hasPropertyReplay(
    value: Record<string, unknown>
): value is { readonly propertyReplay: PropertyReplaySelection; } {
    return Object.hasOwn(value, 'propertyReplay');
}

export function assertReplaySelection(command: RunCommand, valid: boolean): void {
    if (!valid && hasPropertyReplay(command)) {
        throw new RunCollectionError(
            'Witness replay requires exactly one executable property case.',
            { cause: null },
            'witness-replay'
        );
    }
}

export function propertyReplayContext(
    command: RunCommand
): Record<PropertyKey, never> | { readonly propertyReplay: PropertyReplaySelection; } {
    return hasPropertyReplay(command) ? { propertyReplay: command.propertyReplay } : {};
}

function orderedNonEmptyRunCases<Case>(
    cases: NonEmptyReadonlyArray<Case>,
    order: RunOrder,
    seed: RunSeed
): NonEmptyReadonlyArray<Case> {
    const orderedCases = orderedRunItems(cases, order, seed);
    const firstCase = orderedCases[0];

    if (firstCase === undefined) {
        throw new Error('Run ordering produced an empty case plan.');
    }

    return [ firstCase, ...orderedCases.slice(1) ];
}

export function orderedTestPlan(testPlan: TestPlan, order: RunOrder, seed: RunSeed): TestPlan {
    const cases = orderedNonEmptyRunCases(testPlan.cases, order, seed);

    return { ...testPlan, cases };
}

export function createSeededTestPlan(testPlan: TestPlan): OrderedSeededTestPlan {
    const seed = { value: createRandomRunSeed() };

    return {
        seed,
        testPlan: orderedTestPlan(testPlan, 'seeded', seed)
    };
}

function invalidFamilyMessage(testFamily: string, expectedFamily: RunTestFamily): string {
    return `Run profile "${expectedFamily}" cannot run test case authored for "${testFamily}".`;
}

function assertTestFamily(testFamily: string | null, expectedFamily: RunTestFamily): void {
    if (testFamily !== null && testFamily !== expectedFamily) {
        throw new RunCollectionError(invalidFamilyMessage(testFamily, expectedFamily), { cause: null }, 'loader');
    }
}

function assertMicrotestCaseHasNoResourceDescriptors(
    testCase: ResourceAttachedRunCase,
    expectedFamily: RunTestFamily
): void {
    if (
        (expectedFamily === 'microtest' || expectedFamily === 'property') &&
        hasAttachedResourceDescriptors(testCase.resourceAttachments)
    ) {
        throw new RunCollectionError(
            `Run profile "${expectedFamily}" cannot run test cases with resource descriptors.`,
            { cause: null },
            'loader'
        );
    }
}

function microtestCaptureControlsMessage(): string {
    return 'Run profile "microtest" cannot run test cases with authored capture controls.';
}

function assertMicrotestCaseHasNoCaptureControls(testCase: ProfileControlledRunCase, profile: ProfileConfig): void {
    if (profile.testFamily === 'microtest' && testCase.controls.capture !== null) {
        throw new RunCollectionError(microtestCaptureControlsMessage(), { cause: null }, 'loader');
    }
}

function isPositiveSafeInteger(value: number): boolean {
    return Number.isSafeInteger(value) && value > 0;
}

function timeoutControlsMessage(timeoutMilliseconds: number, profile: ProfileConfig): string {
    return [
        `Run profile "${profileFamilyId(profile)}" cannot run test case timeoutMilliseconds ${timeoutMilliseconds};`,
        `expected positive safe integer <= ${profile.timeouts.softMilliseconds}.`
    ]
        .join(' ');
}

function assertCaseTimeoutControls(testCase: ProfileControlledRunCase, profile: ProfileConfig): void {
    const { timeoutMilliseconds } = testCase.controls;

    if (timeoutMilliseconds === null) {
        return;
    }

    if (
        !isPositiveSafeInteger(timeoutMilliseconds) ||
        timeoutMilliseconds > profile.timeouts.softMilliseconds
    ) {
        throw new RunCollectionError(timeoutControlsMessage(timeoutMilliseconds, profile), { cause: null }, 'loader');
    }
}

function assertCaseControlsMatchProfile(testCase: ProfileControlledRunCase, profile: ProfileConfig): void {
    assertMicrotestCaseHasNoCaptureControls(testCase, profile);
    assertCaseTimeoutControls(testCase, profile);
}

export function assertTestPlanMatchesTestFamily(testPlan: TestPlan, profile: ProfileConfig | RunTestFamily): void {
    const testFamily = typeof profile === 'string' ? profile : profileFamilyId(profile);
    for (const testCase of testPlan.discoveredCases) {
        assertTestFamily(testCase.testFamily, testFamily);
        assertMicrotestCaseHasNoResourceDescriptors(testCase, testFamily);
    }
}

export function assertCollectedRunPlanMatchesTestFamily(
    plan: CollectedRunPlan,
    profile: ProfileConfig | RunTestFamily
): void {
    const testFamily = typeof profile === 'string' ? profile : profileFamilyId(profile);
    for (const file of plan.discoveredFiles) {
        for (const testCase of file.cases) {
            assertTestFamily(testCase.testFamily, testFamily);
            assertMicrotestCaseHasNoResourceDescriptors(testCase, testFamily);
        }
    }
}

export function assertTestPlanCasesMatchProfilePolicy(testPlan: TestPlan, profile: ProfileConfig): void {
    for (const testCase of testPlan.cases) {
        assertCaseControlsMatchProfile(testCase, profile);
    }
}

function assertCollectedCaseControls(plan: CollectedRunPlan, profile: ProfileConfig): void {
    for (const file of plan.files) {
        for (const testCase of file.cases) {
            assertCaseControlsMatchProfile(testCase, profile);
        }
    }
}

export function assertCollectedRunPlanCasesMatchProfilePolicy(
    plan: CollectedRunPlan,
    profile: ProfileConfig
): void {
    const propertyPolicy = profile.testFamily === 'property' || profile.testFamily === 'integration'
        ? profile.property
        : null;
    if (propertyPolicy !== null) {
        assertCollectedPropertyPolicies(plan, {
            testFamily: profileFamilyId(profile),
            propertyPolicy,
            timeoutMilliseconds: profile.timeouts.softMilliseconds
        });
    }
    if (profile.testFamily !== 'property') {
        assertCollectedCaseControls(plan, profile);
    }
}
function selectedCases<Case>(
    cases: NonEmptyReadonlyArray<Case>,
    selection: RunRequest['selection'],
    matchesCase: (testCase: Case) => boolean
): SelectedRunCases<Case> {
    if (selection.kind === 'all') {
        return {
            discoveredCases: cases,
            plannedCases: cases
        };
    }

    return {
        discoveredCases: cases,
        plannedCases: cases.filter(matchesCase)
    };
}

function matchesTestPlanCase(selection: RunRequest['selection']): (testCase: TestPlanCase) => boolean {
    if (selection.kind === 'all') {
        return function keepAllCases() {
            return true;
        };
    }

    return function testPlanCaseMatches(testCase) {
        return selection.kind !== 'none' && matchesRunFilter(selection.filter, {
            annotations: testCase.annotations,
            id: testCase.id,
            workId: testCase.workId
        });
    };
}

function selectedTestPlanCases(testPlan: TestPlan, selection: RunRequest['selection']): SelectedRunCases<TestPlanCase> {
    return selectedCases(testPlan.discoveredCases, selection, matchesTestPlanCase(selection));
}

export function selectedNonEmptyTestPlanCases(
    testPlan: TestPlan,
    selection: RunRequest['selection']
): NonEmptyReadonlyArray<TestPlanCase> | null {
    const cases = selectedTestPlanCases(testPlan, selection).plannedCases;
    const firstCase = cases[0];

    return firstCase === undefined ? null : [ firstCase, ...cases.slice(1) ];
}

export function selectedTestPlan(testPlan: TestPlan, selection: RunRequest['selection']): TestPlan {
    const cases = selectedNonEmptyTestPlanCases(testPlan, selection);

    if (cases === null) {
        noTestsCollected('Run selection matched no test cases.');
    }

    return {
        ...testPlan,
        cases
    };
}

function collectedCaseId(file: string, testCase: CollectedRunCase): CaseId {
    return createCaseId(
        file,
        testCase.suitePath.map(function toTitle(entry) {
            return entry.title;
        }),
        testCase.title,
        testCase.params
    );
}

function collectedCases(files: readonly CollectedRunFile[]): readonly CollectedCaseInput[] {
    return files.flatMap(function collectFileCases(file) {
        return file.cases.map(function collectCase(testCase) {
            return {
                file: file.file,
                testCase
            };
        });
    });
}

function matchesCollectedCase(selection: RunRequest['selection']): (input: CollectedCaseInput) => boolean {
    if (selection.kind === 'all') {
        return function keepAllCases() {
            return true;
        };
    }

    return function collectedCaseMatches(input) {
        const id = collectedCaseId(input.file, input.testCase);

        return selection.kind !== 'none' && matchesRunFilter(selection.filter, {
            annotations: input.testCase.annotations,
            id,
            workId: input.testCase.workId ?? createDefaultWorkId(id)
        });
    };
}

function collectedRunFile(file: string, cases: readonly CollectedRunCase[]): CollectedRunFile | null {
    if (cases.length === 0) {
        return null;
    }

    return { cases, file };
}

function collectedRunFiles(cases: readonly CollectedCaseInput[]): readonly CollectedRunFile[] {
    return Array
        .from(Map.groupBy(cases, function groupByFile(input) {
            return input.file;
        }))
        .flatMap(function toCollectedFile([ file, fileCases ]) {
            const plannedFile = collectedRunFile(
                file,
                fileCases.map(function toTestCase(input) {
                    return input.testCase;
                })
            );

            return plannedFile === null ? [] : [ plannedFile ];
        });
}

export function selectedCollectedRunPlan(plan: CollectedRunPlan, selection: RunRequest['selection']): CollectedRunPlan {
    const discoveredCases = collectedCases(plan.discoveredFiles);
    const plannedCases = selection.kind === 'all'
        ? discoveredCases
        : discoveredCases.filter(matchesCollectedCase(selection));

    return {
        ...plan,
        files: collectedRunFiles(plannedCases)
    };
}

export function assertCollectedRunPlanHasCases(plan: CollectedRunPlan): void {
    if (
        plan.files.every(function fileHasNoCases(file) {
            return file.cases.length === 0;
        })
    ) {
        noTestsCollected('Run selection matched no test cases.');
    }
}

export function resolveLastFailedSelection(
    selection: RunSelection,
    failedCases: readonly CaseId[],
    failedWork: readonly WorkId[]
): RunSelection {
    const cases = failedCases.map(function unexpandedCase(id) {
        return all([ caseId(id), { kind: 'family-variant', variant: null } ]);
    });
    const work = failedWork.map(function exactWork(id) {
        return { kind: 'work-id' as const, id };
    });
    const [ first, ...rest ] = [ ...cases, ...work ];
    if (first === undefined || selection.kind === 'none') {
        return { kind: 'none' };
    }
    const failed = any([ first, ...rest ]);
    return { kind: 'filter', filter: selection.kind === 'all' ? failed : all([ selection.filter, failed ]) };
}

type CollectionPolicy = {
    readonly testFamily: RunTestFamily;
    readonly propertyPolicy: RunFacts['execution']['propertyPolicy'];
    readonly timeoutMilliseconds: number;
};

type CollectionReplayPolicy = CollectionPolicy & { readonly replay: ReplayWire | null; };
function hasReplayPolicy(policy: CollectionPolicy): policy is CollectionReplayPolicy {
    return Object.hasOwn(policy, 'replay');
}

function requiresPropertyPolicy(testPlan: TestPlan, family: RunTestFamily): boolean {
    return family === 'property' || testPlan.cases.some(function propertyCase(testCase) {
        return testCase.execution.kind === 'body' && testCase.execution.bodyMode === 'property';
    });
}

export function assertTestPlanCollectionPolicy(testPlan: TestPlan, policy: CollectionPolicy): void {
    assertTestPlanMatchesTestFamily(testPlan, policy.testFamily);
    if (policy.propertyPolicy === null && requiresPropertyPolicy(testPlan, policy.testFamily)) {
        throw new RunCollectionError('Property collection requires profile policy.', { cause: null }, 'loader');
    }
}

export function resolveTestPlanCollectionPolicy(
    testPlan: TestPlan,
    policy: CollectionPolicy | CollectionReplayPolicy
): TestPlan {
    if (hasReplayPolicy(policy) && policy.replay?.kind === 'record') {
        return testPlan;
    }
    assertTestPlanCollectionPolicy(testPlan, policy);
    return policy.propertyPolicy === null
        ? testPlan
        : resolveTestPlanPropertyPolicy(testPlan, { ...policy, propertyPolicy: policy.propertyPolicy });
}
