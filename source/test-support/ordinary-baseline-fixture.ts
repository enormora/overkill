import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import type { TestScope } from '@overkill-dev/test';
import type {
    normalizeConfig,
    RunCommand,
    RunOrchestrator,
    ProjectProfileFiles,
    OrdinaryBaselineAdapter
} from '../packages/run/run.entry-point.ts';
import { defineBaselineAdapter } from '../run/baseline-adapter.ts';
import { createOrdinaryBaselineStore, type OrdinaryBaselineStore } from '../run/baseline-store.ts';
import type { OrdinaryBaselineEntry } from '../run/baseline-record.ts';
import { defaultRunRequest } from './run-command-factory.ts';
import { integrationFixturePath, integrationSdkBuild, integrationSdkEntryPoint } from './integration-sdk-build.ts';

export const ordinaryBaselineFixtureFile = 'source/integration-tests/runtime/fixtures/ordinary-baselines.test.ts';

type BaselineSdk = {
    readonly defineBaselineAdapter: typeof defineBaselineAdapter;
    readonly normalizeConfig: typeof normalizeConfig;
    readonly orchestrator: RunOrchestrator;
};
type BaselineFixtureSdk = BaselineSdk & { readonly fixtureFile: string; };

async function loadBaselineFixtureSdk(edition: 'checkout' | 'source'): Promise<BaselineFixtureSdk> {
    const compiled = edition === 'checkout' && integrationSdkBuild !== null;
    const sdk = compiled
        ? await import(integrationSdkEntryPoint('run/run.entry-point').href) as BaselineSdk
        : await import('../packages/run/run.entry-point.ts');
    return {
        defineBaselineAdapter: sdk.defineBaselineAdapter,
        normalizeConfig: sdk.normalizeConfig,
        orchestrator: sdk.orchestrator,
        fixtureFile: compiled ? integrationFixturePath(ordinaryBaselineFixtureFile) : ordinaryBaselineFixtureFile
    };
}
type ObservationProposal = { readonly actual: number; };
type ObservationComparison = { readonly actual: number; readonly expected: number; };
type Execution = 'in-process' | 'supervised-process' | 'worker-pool';
type ObservationControl = {
    readonly adapter: OrdinaryBaselineAdapter;
    readonly setActual: (value: number) => void;
    readonly setTolerance: (value: number) => void;
    readonly setMissingObservation: (value: boolean) => void;
    readonly observations: () => number;
};
export type OrdinaryBaselineFixture = ObservationControl & {
    readonly command: RunCommand;
    readonly directory: string;
    readonly fixtureFile: string;
    readonly runner: RunOrchestrator;
    readonly entries: () => Promise<readonly OrdinaryBaselineEntry[]>;
    readonly store: () => Promise<OrdinaryBaselineStore>;
};
function createSdkObservationAdapter(
    payloadKind: 'binary' | 'text',
    defineAdapter: typeof defineBaselineAdapter
): ObservationControl {
    let actual = 42;
    let tolerance = 0;
    let observations = 0;
    let missing = false;
    const adapter = defineAdapter({
        subtype: 'content-snapshot',
        comparisonContext: {},
        adapter: {
            id: 'output',
            async observe({ work }) {
                observations += 1;
                return missing && work.case.title === 'second'
                    ? { kind: 'missing', reason: 'Observation unavailable.' }
                    : { kind: 'observed', value: actual };
            },
            async propose(input: ObservationProposal) {
                return input.actual;
            },
            async compare(input: ObservationComparison) {
                return Math.abs(input.actual - input.expected) <= tolerance
                    ? { kind: 'match' }
                    : {
                        kind: 'mismatch',
                        diagnostics: [ { actual: input.actual, expected: input.expected, summary: 'Output changed.' } ]
                    };
            }
        },
        toComparisonValue(value: number) {
            return value;
        },
        async encode(value: number) {
            return payloadKind === 'text'
                ? { kind: 'text', text: String(value) }
                : { kind: 'binary', bytes: new Uint8Array([ value ]) };
        },
        async decode(payload) {
            if (payload.kind === 'text') {
                return Number(payload.text);
            }
            const [ value ] = payload.bytes;
            if (value === undefined) {
                throw new Error('Empty binary baseline.');
            }
            return value;
        }
    });
    return {
        adapter,
        setTolerance(value) {
            tolerance = value;
        },
        setActual(value) {
            actual = value;
        },
        setMissingObservation(value) {
            missing = value;
        },
        observations() {
            return observations;
        }
    };
}
export function createObservationAdapter(payloadKind: 'binary' | 'text'): ObservationControl {
    return createSdkObservationAdapter(payloadKind, defineBaselineAdapter);
}

async function createBaselineProject(
    directory: string,
    execution: Execution,
    payloadKind: 'binary' | 'text',
    sdk: BaselineFixtureSdk
): Promise<OrdinaryBaselineFixture> {
    const control = createSdkObservationAdapter(payloadKind, sdk.defineBaselineAdapter);
    const baselines = { directory, adapters: [ control.adapter ] };
    const files: ProjectProfileFiles = { include: [ sdk.fixtureFile ] };
    const config = sdk.normalizeConfig({
        runtimeStateDir: `${directory}/runtime`,
        profiles: {
            unit: execution === 'worker-pool'
                ? {
                    testFamily: 'integration',
                    files,
                    baselines,
                    timeouts: { collectionMilliseconds: 30_000 },
                    execution: { processModel: 'worker-pool', maxWorkers: 2 }
                }
                : {
                    testFamily: 'microtest',
                    files,
                    baselines,
                    timeouts: { collectionMilliseconds: 30_000 },
                    execution: { processModel: execution }
                }
        }
    });
    const command: RunCommand = {
        config: { ...config, reporters: [] },
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({ profile: 'unit' })
    };
    return {
        ...control,
        command,
        directory,
        fixtureFile: sdk.fixtureFile,
        runner: sdk.orchestrator,
        async entries() {
            return await sdk.orchestrator.baseline.list({ ...command, request: { paths: [], profile: 'unit' } });
        },
        async store() {
            return await createOrdinaryBaselineStore({ directory, projectRoot: process.cwd(), maxBytes: 1_048_576 });
        }
    };
}

export async function checkoutOrdinaryBaselineProject(
    directory: string,
    execution: Execution,
    payloadKind: 'binary' | 'text'
): Promise<OrdinaryBaselineFixture> {
    return await createBaselineProject(directory, execution, payloadKind, await loadBaselineFixtureSdk('checkout'));
}

async function createTemporaryBaselineProject(
    cleanup: TestScope['cleanup'],
    execution: Execution,
    payloadKind: 'binary' | 'text',
    sdk: BaselineFixtureSdk
): Promise<OrdinaryBaselineFixture> {
    await mkdir('target', { recursive: true });
    const directory = await mkdtemp('target/ordinary-baselines-');
    cleanup(async function () {
        await rm(directory, { recursive: true, force: true });
    });
    return await createBaselineProject(directory, execution, payloadKind, sdk);
}

export async function createOrdinaryBaselineFixture(
    cleanup: TestScope['cleanup'],
    execution: Execution,
    payloadKind: 'binary' | 'text'
): Promise<OrdinaryBaselineFixture> {
    return await createTemporaryBaselineProject(
        cleanup,
        execution,
        payloadKind,
        await loadBaselineFixtureSdk('source')
    );
}

export async function createCheckoutOrdinaryBaselineFixture(
    cleanup: TestScope['cleanup'],
    execution: Execution,
    payloadKind: 'binary' | 'text'
): Promise<OrdinaryBaselineFixture> {
    return await createTemporaryBaselineProject(
        cleanup,
        execution,
        payloadKind,
        await loadBaselineFixtureSdk('checkout')
    );
}

export const matchingSavedBaselines = defineCompositeAssertion({
    name: 'matches the saved baselines',
    async assert(check, fixture: OrdinaryBaselineFixture) {
        const compared = await fixture.runner.run(fixture.command, { timing: null });
        return check.equal(compared.status, 'passed');
    }
});
export const successfulBaselineUpdate = defineCompositeAssertion({
    name: 'completes the baseline update',
    async assert(check, command: RunCommand) {
        const { orchestrator } = await loadBaselineFixtureSdk('source');
        const updated = await orchestrator.baseline.update(command, { timing: null });
        return check.equal(updated.result.status, 'passed');
    }
});
