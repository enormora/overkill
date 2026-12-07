import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
    type CompositeCheckBuilder,
    type CompositeAssertionReturn,
    defineCompositeAssertion
} from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';
import {
    type CalibrationReferenceReport,
    readCalibrationReferenceReport
} from '../../packages/bench/bench.entry-point.ts';
import type {
    BenchmarkBaselineRunResult,
    RunReporterDeliveryResult,
    RunCommand,
    RunOrchestrator
} from '../../packages/run/run.entry-point.ts';

import type { StoredCalibration } from '../../baselines/calibration-reference.ts';

import { benchmarkFixtureRunner, createBaselineWorkflowRunner } from '../../test-support/benchmark-baseline-fixture.ts';
import type { RunResult } from '../../engine/run-result.ts';

import {
    normalizationCommand,
    normalizationFixtureFile,
    rawNormalizationFixtureFile,
    normalizationReferences,
    withBaselineAdapters,
    baselineCommand,
    replaceSavedCalibration
} from '../../test-support/benchmark-normalization-fixture.ts';

const saveReference = defineCompositeAssertion({
    name: 'save reference',
    async assert(check, runner: RunOrchestrator, command: RunCommand) {
        const capture = await runner.bench.calibrate(command, { timing: null });
        const initialChecks = check.equal(capture.result.status, 'passed');
        const store = await normalizationReferences(command);
        const [ reference ] = await store.list();
        if (reference === undefined) {
            return check.group([ initialChecks, check.defined(reference) ]);
        }

        await store.write('bench', [ {
            ...reference.snapshot,
            samples: reference.snapshot.samples.map(function fixedSample() {
                return 100;
            })
        } ], function owners() {
            return reference.owners;
        });
        const saved = await runner.bench.baseline.update(command, { timing: null });
        return check.group([
            initialChecks,
            check.equal(saved.result.status, 'passed'),
            check.equal(saved.writeOutcome.kind, 'written')
        ]);
    }
});
function baselineBudgetChecks(
    check: CompositeCheckBuilder<'assert'>,
    measured: NonNullable<RunResult['perTest'][number]['benchmark']>
): CompositeAssertionReturn<'assert'> {
    return check.group([
        check.equal(measured.normalization?.metrics.value?.budgets[0]?.maximum, 300),
        check.equal(measured.budgets[0]?.estimate, 0.5)
    ]);
}
const assertSavedReference = defineCompositeAssertion({
    name: 'saved reference',
    assert(check, result: RunResult) {
        const measured = result.perTest[0]?.benchmark;
        if (measured === undefined || measured === null) {
            return check.group([ check.defined(measured), check.notNull(measured) ]);
        }
        return check.group([
            check.deepEqual(result.runnerErrors, []),
            check.equal(result.status, 'passed'),
            check.partialDeepEqual(measured, {
                normalization: { metrics: { value: { source: 'baseline', summary: { median: 200 } } } }
            }),
            baselineBudgetChecks(check, measured)
        ]);
    }
});
type AdapterExpansion = {
    readonly unchanged: BenchmarkBaselineRunResult;
    readonly expanded: RunCommand;
    readonly updated: BenchmarkBaselineRunResult;
    readonly matching: RunResult;
};
async function expandSavedAdapters(runner: RunOrchestrator, command: RunCommand): Promise<AdapterExpansion> {
    const unchanged = await runner.bench.baseline.diff(command, { timing: null });
    await replaceSavedCalibration(command, 'first', 'actual');
    const expanded = withBaselineAdapters(command, [ 'first', 'second' ]);
    const updated = await runner.bench.baseline.update(expanded, { timing: null });
    const matching = await runner.bench.run(expanded, { timing: null });
    return { unchanged, expanded, updated, matching };
}
const assertAdapterExpansion = defineCompositeAssertion({
    name: 'adapter expansion preserves earlier expectations',
    assert(check, expansion: AdapterExpansion) {
        const { unchanged, updated, matching } = expansion;
        return check.group([
            check.deepEqual(unchanged.changes, []),
            check.equal(unchanged.result.status, 'passed'),
            check.equal(updated.result.status, 'passed'),
            check.deepEqual(
                updated.changes.map(function changedAdapter(change) {
                    return [ change.kind, change.baseline.adapter ];
                }),
                [ [ 'create', 'second' ] ]
            ),
            check.deepEqual(matching.runnerErrors, []),
            check.equal(matching.status, 'passed')
        ]);
    }
});
const assertConflictingReferences = defineCompositeAssertion({
    name: 'matching adapters reject conflicting references',
    async assert(check, runner: RunOrchestrator, command: RunCommand) {
        const result = await runner.bench.run(command, { timing: null });
        return check.group([
            check.equal(result.status, 'failed'),
            check.true(result.runnerErrors.some(function incompatibleReference(error) {
                return error.subtype === 'measurement' && error.message.includes('disagree');
            })),
            check.equal(result.perTest[0]?.benchmark?.normalization?.comparability.kind, 'non-comparable')
        ]);
    }
});
function rawCommand(command: RunCommand): RunCommand {
    const profile = command.config.profiles.bench;
    if (profile?.testFamily !== 'benchmark') {
        throw new Error('Expected benchmark profile.');
    }
    return {
        ...command,
        request: { ...command.request, selection: { kind: 'all' as const } },
        config: {
            ...command.config,
            profiles: {
                ...command
                    .config
                    .profiles,
                bench: {
                    ...profile,
                    files: {
                        exclude: [],
                        include: [ rawNormalizationFixtureFile ]
                    }
                }
            }
        }
    };
}
const assertStaleDiffAndApply = defineCompositeAssertion({
    name: 'stale diff and apply',
    async assert(check, runner: RunOrchestrator, raw: RunCommand) {
        const store = await normalizationReferences(raw);
        const diff = await runner.bench.baseline.diff(raw, { timing: null });
        const initialChecks = check.deepEqual(
            diff.calibrationChanges.map(function kind(change) {
                return change.kind;
            }),
            [ 'remove' ]
        );
        const references = await store.list();
        const intermediateChecks = check.equal(references.length, 1);
        const applied = await runner.bench.baseline.apply(raw, { timing: null });
        return check.group([
            initialChecks,
            intermediateChecks,
            check.equal(
                applied
                    .result
                    .status,
                'passed'
            ),
            check.deepEqual(await store.list(), [])
        ]);
    }
});
function boundedCapture(command: RunCommand): RunCommand {
    const profile = command.config.profiles.bench;
    if (profile?.testFamily !== 'benchmark') {
        throw new Error('Expected benchmark profile.');
    }
    return {
        ...command,
        config: {
            ...command.config,
            profiles: {
                ...command
                    .config
                    .profiles,
                bench: { ...profile, attachments: { ...profile.attachments, maxArtifactBytes: 1 } }
            }
        }
    };
}
function completeCapture(command: RunCommand): RunCommand {
    const profile = command.config.profiles.bench;
    if (profile?.testFamily !== 'benchmark') {
        throw new Error('Expected benchmark profile.');
    }
    return {
        ...command,
        request: { ...command.request, selection: { kind: 'all' } },
        config: {
            ...command.config,
            profiles: {
                ...command
                    .config
                    .profiles,
                bench: {
                    ...profile,
                    files: {
                        exclude: [],
                        include: [
                            normalizationFixtureFile,
                            rawNormalizationFixtureFile
                        ]
                    }
                }
            }
        }
    };
}
type CapturedReferences = {
    readonly capture: Awaited<ReturnType<typeof benchmarkFixtureRunner.bench.calibrate>>;
    readonly references: readonly StoredCalibration[];
};
async function captureReferences(runner: RunOrchestrator, command: RunCommand): Promise<CapturedReferences> {
    const capture = await runner.bench.calibrate(command, { timing: null });
    const store = await normalizationReferences(command);
    return { capture, references: await store.list() };
}
const calibrationCapture = defineCompositeAssertion({
    name: 'calibration capture',
    assert(check, capture: CapturedReferences['capture']) {
        return check.group([
            check.deepEqual(capture.result.runnerErrors, []),
            check.equal(capture.result.status, 'passed')
        ]);
    }
});

type PartialPublicationFailureEvidence = {
    readonly capture: RunReporterDeliveryResult;
    readonly report: CalibrationReferenceReport;
    readonly completedPath: string;
};

const partialPublicationFailure = defineCompositeAssertion({
    name: 'partial publication failure',
    assert(
        check,
        { capture, report, completedPath }: PartialPublicationFailureEvidence
    ) {
        return check.group([
            check.equal(capture.result.status, 'failed'),
            check.deepEqual(
                { outcome: report.outcome, completed: report.completed },
                { outcome: 'failed', completed: [ completedPath ] }
            )
        ]);
    }
});

type BlockedReferencePublication = {
    readonly command: RunCommand;
    readonly initial: CapturedReferences['capture'];
    readonly completedPath: string;
};
async function blockedReferencePublication(cleanup: TestScope['cleanup']): Promise<BlockedReferencePublication> {
    const command = await normalizationCommand(cleanup, 'supervised-process', 'capture multiple references');
    const store = await normalizationReferences(command);
    const { references, capture } = await captureReferences(benchmarkFixtureRunner, command);
    const first = references.find(function (reference) {
        return reference.snapshot.identity.workload.name === 'reference ticks';
    });
    const second = references.find(function (reference) {
        return reference.snapshot.identity.workload.name === 'second reference ticks';
    });
    if (first === undefined || second === undefined) {
        throw new Error('Expected both calibration references.');
    }
    await store.remove(references);
    await mkdir(join(command.cwd, store.pathOf(second)), { recursive: true });
    return { command, initial: capture, completedPath: store.pathOf(first) };
}
const assertLimitedInventories = defineCompositeAssertion({
    name: 'title- and path-limited inventory',
    async assert(check, runner: RunOrchestrator, raw: RunCommand, references: readonly StoredCalibration[]) {
        const store = await normalizationReferences(raw);
        async function preserveReferences(request: RunCommand['request']): Promise<CompositeAssertionReturn<'assert'>> {
            const applied = await runner.bench.baseline.apply({ ...raw, request }, { timing: null });
            return check.group([
                check.equal(applied.result.status, 'passed'),
                check.deepEqual(await store.list(), references)
            ]);
        }
        const titleLimited = await preserveReferences({
            ...raw.request,
            selection: { kind: 'filter', filter: { kind: 'equals', field: 'title', value: 'raw metric' } }
        });
        const pathLimited = await preserveReferences({ ...raw.request, paths: [ rawNormalizationFixtureFile ] });
        return check.group([ titleLimited, pathLimited ]);
    }
});

export const testNode = suite('saved normalization references', [
    test('reports completed references after a later publication failure', async function (scope: TestScope) {
        const { command, initial, completedPath } = await blockedReferencePublication(scope.cleanup);
        scope.assert(calibrationCapture, initial);
        const capture = await benchmarkFixtureRunner.bench.calibrate(command, { timing: null });
        const report = readCalibrationReferenceReport(capture.result);
        scope.require.defined(report);
        scope.assert(partialPublicationFailure, { capture, report, completedPath });
        const written = await stat(join(command.cwd, completedPath));
        scope.assert.true(written.isFile());
        return scope.assert.collect();
    }),
    test('blocks capture when its reference report cannot fit the artifact limit', async function (scope) {
        const command = boundedCapture(
            await normalizationCommand(scope.cleanup, 'supervised-process', 'normalized metric')
        );
        const capture = await benchmarkFixtureRunner.bench.calibrate(command, { timing: null });
        const store = await normalizationReferences(command);
        await scope.assert(
            defineCompositeAssertion({
                name: 'blocks capture when its reference report cannot fit the artifact limit',
                async assert(check) {
                    return check.group([
                        check.equal(capture.result.status, 'failed'),
                        check.true(capture.result.runnerErrors.some(function (error) {
                            return error.subtype === 'artifact';
                        })),
                        check.deepEqual(await store.list(), [])
                    ]);
                }
            })
        );
        return scope.assert.collect();
    }),
    test('captures raw benchmarks without writing calibration references', async function (scope: TestScope) {
        const command = rawCommand(
            await normalizationCommand(scope.cleanup, 'supervised-process', 'normalized metric')
        );
        const capture = await benchmarkFixtureRunner.bench.calibrate(command, { timing: null });
        const store = await normalizationReferences(command);
        scope.assert(
            defineCompositeAssertion({
                name: 'captures raw benchmarks without writing calibration references',
                assert(check) {
                    return check.group([
                        check.equal(capture.result.status, 'passed'),
                        check.equal(capture.result.perTest[0]?.benchmark?.samples, 0)
                    ]);
                }
            })
        );
        const report = readCalibrationReferenceReport(capture.result);
        scope.require.defined(report);
        await scope.assert(
            defineCompositeAssertion({
                name: 'captures raw benchmarks without writing calibration references',
                async assert(check) {
                    return check.group([
                        check.deepEqual(report, {
                            changes: [],
                            completed: [],
                            outcome: 'written'
                        }),
                        check.deepEqual(await store.list(), [])
                    ]);
                }
            })
        );
        return scope.assert.collect();
    }),
    test('deduplicates captures and excludes raw cases from calibration ownership', async function (scope: TestScope) {
        const command = completeCapture(
            await normalizationCommand(scope.cleanup, 'supervised-process', 'normalized metric')
        );
        const { references, capture: referencesCapture } = await captureReferences(benchmarkFixtureRunner, command);
        scope.assert(calibrationCapture, referencesCapture);
        const first = references.find(function (reference) {
            return reference.snapshot.identity.workload.name === 'reference ticks';
        });
        scope.require.defined(first);
        scope.assert(
            defineCompositeAssertion({
                name: 'deduplicates captures and excludes raw cases from calibration ownership',
                assert(check) {
                    return check.group([
                        check.equal(references.length, 2),
                        check.deepEqual(
                            first
                                .owners
                                .map(function (owner) {
                                    return owner.case.title;
                                })
                                .toSorted(function alphabetical(left, right) {
                                    return left.localeCompare(right);
                                }),
                            [
                                'capture multiple references',
                                'capture skips benchmark fixtures',
                                'mixed normalized and raw metrics',
                                'normalized metric'
                            ]
                        )
                    ]);
                }
            })
        );
        return scope.assert.collect();
    }),
    test('preserves expectation identity while adapters change', async function (scope) {
        const command = await baselineCommand(scope.cleanup, [ 'first' ]);
        const runner = await createBaselineWorkflowRunner();
        await scope.assert(saveReference, runner, command);
        const expansion = await expandSavedAdapters(runner, command);
        scope.assert(assertAdapterExpansion, expansion);
        await replaceSavedCalibration(command, 'first', 'reference');
        scope.assert(assertSavedReference, await runner.bench.run(command, { timing: null }));
        await scope.assert(assertConflictingReferences, runner, expansion.expanded);
        return scope.assert.collect();
    }),
    test(
        'preserves references on limited apply and removes stale references only on full apply',
        async function (scope) {
            const command = await normalizationCommand(scope.cleanup, 'supervised-process', 'normalized metric');
            const runner = await createBaselineWorkflowRunner();
            const { references, capture } = await captureReferences(runner, command);
            scope.assert(calibrationCapture, capture);
            const raw = rawCommand(command);
            await scope.assert(assertLimitedInventories, runner, raw, references);
            const ordinary = await runner.bench.run(raw, { timing: null });
            scope.assert.equal(ordinary.status, 'failed');
            await scope.assert(assertStaleDiffAndApply, runner, raw);
            return scope.assert.collect();
        }
    )
]);
