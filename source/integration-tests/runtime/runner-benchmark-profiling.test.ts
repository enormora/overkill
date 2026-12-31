import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { suite, table, test, type TestScope } from '@overkill-dev/test';
import {
    defineCompositeAssertion,
    type CompositeAssertionReturn,
    type CompositeCheckBuilder
} from '@overkill-dev/test/assert';
import { z } from 'zod/v4';
import { defaultRunRequest } from '../../test-support/run-command-factory.ts';
import {
    normalizeConfig,
    orchestrator,
    readBenchmarkProfileReport,
    type BenchmarkExecution,
    type BenchmarkProfileReport,
    type RunCommand,
    type RunnerResult,
    type RunSelection
} from '../../packages/run/run.entry-point.ts';

const fixtures = 'source/integration-tests/runtime/fixtures';
const profileCases = [
    { processModel: 'worker-pool', fixture: 'workload-profiling', target: 'worker', expected: 2, unavailable: 2 },
    {
        processModel: 'supervised-process',
        fixture: 'workload-profiling',
        target: 'supervised-process',
        expected: 2,
        unavailable: 2
    },
    { processModel: 'worker-pool', fixture: 'external-process', target: 'node-child', expected: 2, unavailable: 0 },
    { processModel: 'worker-pool', fixture: 'cold-import', target: 'node-child', expected: 2, unavailable: 0 }
] as const;
type ProfileCase = typeof profileCases[number];

function selectFixtureWork(scenario: ProfileCase): RunSelection {
    if (scenario.fixture === 'workload-profiling') {
        return { kind: 'filter', filter: { kind: 'equals', field: 'workload', value: 'small' } };
    }
    return scenario.fixture === 'external-process'
        ? { kind: 'filter', filter: { kind: 'equals', field: 'title', value: 'pipe child probe' } }
        : { kind: 'all' };
}

async function createCommand(cleanup: TestScope['cleanup'], scenario: ProfileCase): Promise<RunCommand> {
    const directory = await mkdtemp(join(tmpdir(), 'overkill-profile-test-'));
    cleanup(async function removeState() {
        await rm(directory, { recursive: true, force: true });
    });
    const selection = selectFixtureWork(scenario);
    const processModel: BenchmarkExecution['processModel'] = scenario.processModel;
    return {
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({ profile: 'profiling', selection }),
        config: normalizeConfig({
            runtimeStateDir: directory,
            profiles: {
                profiling: {
                    testFamily: 'benchmark',
                    files: { include: [ `${fixtures}/${scenario.fixture}.bench.test.ts` ] },
                    timeouts: { collectionMilliseconds: 30_000 },
                    execution: { processModel }
                }
            }
        })
    };
}

async function isNativeProfile(path: string, kind: 'cpu' | 'heap'): Promise<boolean> {
    const bytes = await readFile(path, 'utf8');
    const key = kind === 'cpu' ? 'nodes' : 'head';
    const keySchema = z.union([ z.array(z.unknown()), z.record(z.string(), z.unknown()) ]);
    const nativeProfile = z.looseObject({
        [key]: keySchema
    });
    return nativeProfile.safeParse(JSON.parse(bytes)).success;
}

type RecordedProfile = BenchmarkProfileReport['profiles'][number];

async function checkProfile(
    check: CompositeCheckBuilder<'assert'>,
    profile: RecordedProfile,
    target: ProfileCase['target']
): Promise<CompositeAssertionReturn<'assert'>> {
    const { kind, outcome } = profile;
    if (outcome.status !== 'captured') {
        return check.group([
            check.equal(outcome.status, 'unavailable'),
            check.includes(outcome.reason, 'requires Node process instrumentation')
        ]);
    }
    const nativeProfile = await isNativeProfile(resolve(process.cwd(), outcome.path), kind);
    return check.group([
        check.equal(outcome.target.kind, target),
        check.true(outcome.path.endsWith(kind === 'cpu' ? '.cpuprofile' : '.heapprofile')),
        check.true(nativeProfile)
    ]);
}

const assertCapturedProfiles = defineCompositeAssertion({
    name: 'captured profiles',
    async assert(check, result: RunnerResult, scenario: ProfileCase) {
        const report = readBenchmarkProfileReport(result);
        if (report === null) {
            throw new Error('Missing profiling report.');
        }
        const captured = report.profiles.filter(function (entry) {
            return entry.outcome.status === 'captured';
        });
        return check.group([
            check.equal(result.status, 'passed'),
            check.deepEqual(result.runnerErrors, []),
            check.true(result.perTest.every(function (entry) {
                return entry.benchmark?.samples === 2;
            })),
            check.length(report.profiles, scenario.expected + scenario.unavailable),
            check.length(captured, scenario.expected),
            ...await Promise.all(report.profiles.map(async function checkRecordedProfile(profile) {
                return await checkProfile(check, profile, scenario.target);
            }))
        ]);
    }
});

function limitArtifactSize(command: RunCommand): RunCommand {
    const profile = command.config.profiles.profiling;
    if (profile?.testFamily !== 'benchmark') {
        throw new Error('Expected a benchmark profile.');
    }
    const attachments = { ...profile.attachments, maxArtifactBytes: 64 };
    const profiles = { profiling: { ...profile, attachments } };
    const selection: RunSelection = {
        kind: 'filter',
        filter: { kind: 'equals', field: 'title', value: 'worker measurements' }
    };
    return {
        ...command,
        config: { ...command.config, profiles },
        request: { ...command.request, selection }
    };
}

export const testNode = suite('benchmark workload profiles', [
    table({
        title: 'captures native diagnostic profiles for selected Node targets',
        cases: profileCases,
        caseTitle(scenario) {
            return `${scenario.processModel} ${scenario.fixture}`;
        },
        async test(scope) {
            const scenario = scope.parameters;
            const command = await createCommand(scope.cleanup, scenario);
            const result = await orchestrator.bench.run(command, {
                timing: null,
                profiling: { kinds: [ 'cpu', 'heap' ] }
            });
            await scope.assert(assertCapturedProfiles, result, scenario);
            return scope.assert.collect();
        }
    }),
    test('reports rejected artifacts without changing the benchmark verdict', async function (scope) {
        const command = await createCommand(scope.cleanup, profileCases[0]);
        const result = await orchestrator.bench.run(limitArtifactSize(command), {
            timing: null,
            profiling: { kinds: [ 'cpu' ] }
        });
        scope.assert.equal(result.status, 'passed');
        scope.assert.deepEqual(result.runnerErrors, []);
        const outcome = readBenchmarkProfileReport(result)
            ?.profiles
            .find(function selected(entry) {
                return entry.work.case.title === 'worker measurements';
            })
            ?.outcome;
        scope.assert.partialDeepEqual(outcome ?? {}, {
            status: 'incomplete',
            path: null,
            reason: 'Profile exceeded the remaining artifact storage limit.'
        });
        return scope.assert.collect();
    })
]);
