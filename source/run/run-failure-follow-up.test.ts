import { suite, table, test } from '@overkill-dev/test';

import { resolveFailureFollowUp } from '../engine/failure-follow-up-context.ts';
import type { RunResult, FailureFollowUpAction } from '../engine/run-result.ts';
import {
    completeWitness,
    followUpArtifact,
    followUpFiles,
    followUpResult,
    followUpRerun,
    followUpRun,
    followUpSource,
    followUpWork,
    replayFollowUp,
    witnessArtifact
} from '../test-support/failure-follow-up-fixture.ts';
import { propertyCorpusEntry } from '../test-support/property-corpus.ts';
import { replaySimulationWitness } from '../test-support/witness-replay-preparation.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import type { InvocationNamespace } from './failure-rerun.ts';
import { collectRunFailureFollowUp, observeFailureFollowUpPlan } from './run-failure-follow-up.ts';
import type { ResolvedRun, RunCollectionSource, RunRequest } from './run-types.ts';

const files = followUpFiles([ 'directory', 'config', 'source', 'witness' ], propertyCorpusEntry, 42);

type Evidence = {
    readonly run: ResolvedRun;
    readonly result: RunResult;
    readonly witness: unknown;
    readonly sourceFilePresent: boolean;
    readonly bytes: number;
};

async function resolveActions(
    evidence: Evidence,
    namespace: InvocationNamespace
): Promise<readonly FailureFollowUpAction[]> {
    const paths = evidence.sourceFilePresent
        ? [ 'directory', 'config', 'source', 'witness' ] as const
        : [ 'directory', 'config', 'witness' ] as const;
    return await collectRunFailureFollowUp(namespace, followUpSource, async function resolve() {
        observeFailureFollowUpPlan(evidence.run);
        const actions = await resolveFailureFollowUp(evidence.result);
        return actions.map(function action(entry) {
            return entry.action;
        });
    }, followUpFiles(paths, evidence.witness, evidence.bytes));
}

const ordinaryEvidence = {
    run: followUpRun([ followUpWork ], {}),
    result: followUpResult(followUpWork, []),
    witness: propertyCorpusEntry,
    sourceFilePresent: true,
    bytes: 42
};

type RequestCase = { readonly title: string; readonly request: Partial<RunRequest>; };
const unsupportedRequests: readonly RequestCase[] = [
    { title: 'execution override', request: { execution: { mode: 'serial' } } },
    { title: 'disabled capability restrictions', request: { capabilityRestrictions: { mode: 'disabled' } } },
    {
        title: 'process budget override',
        request: {
            processBudgetOverrides: {
                activeResourceCount: 1,
                javaScriptEngineHeapBytes: null,
                residentSetBytes: null,
                residentSetGrowthBytesPerSecond: null
            }
        }
    },
    { title: 'worker override', request: { workers: 1 } },
    { title: 'baseline update', request: { baselineUpdateMode: 'update' } },
    { title: 'debug', request: { debug: { mode: 'all', selectors: [] } } },
    { title: 'live capture', request: { capture: 'live' } },
    { title: 'coverage', request: { coverage: true } }
];

const unsupported = { kind: 'unavailable', reason: 'unsupported-execution', scope: null } as const;

const witnessEvidence = { ...ordinaryEvidence, result: followUpResult(followUpWork, [ followUpArtifact ]) };
const runtimeWork = {
    ...followUpWork,
    case: { ...followUpWork.case, title: String.raw`a "quoted" \ title`, suite: [ 'group' ], params: '["tuple"]' },
    runtimes: [
        {
            name: 'browser',
            variantId: 'webkit',
            bodyTarget: null,
            dimensions: { locale: 'en', 'invalid.name': 'x', '': 'x', empty: '' },
            scenarios: {}
        },
        { name: 'cache', variantId: 'invalid:variant', bodyTarget: null, dimensions: {}, scenarios: {} },
        { name: 'worker', variantId: null, bodyTarget: null, dimensions: {}, scenarios: {} },
        { name: '-bad', variantId: null, bodyTarget: null, dimensions: {}, scenarios: {} },
        { name: 'bad=name', variantId: null, bodyTarget: null, dimensions: {}, scenarios: {} }
    ],
    workload: { name: 'small', params: {} }
};

type UnavailableContextCase = {
    readonly label: string;
    readonly run: ResolvedRun | null;
    readonly result: RunResult;
    readonly source: RunCollectionSource;
};

const unavailableContextCases: readonly UnavailableContextCase[] = [
    { label: 'no resolved plan', run: null, result: ordinaryEvidence.result, source: followUpSource },
    { label: 'no failure', run: ordinaryEvidence.run, result: runResultFactory.build(), source: followUpSource },
    {
        label: 'missing config origin',
        run: ordinaryEvidence.run,
        result: ordinaryEvidence.result,
        source: { kind: 'configured-files' }
    },
    {
        label: 'invalid command operand',
        run: { ...ordinaryEvidence.run, cwd: '/bad\npath' },
        result: ordinaryEvidence.result,
        source: followUpSource
    }
];

export const testNode = suite('runner failure follow-up', [
    table({
        title: 'chooses the matching CLI namespace',
        cases: [
            { namespace: 'test', expected: followUpRerun },
            { namespace: 'bench', expected: { ...followUpRerun, command: 'bench' } },
            { namespace: 'bench-calibrate', expected: unsupported },
            { namespace: 'baseline', expected: unsupported }
        ] as const,
        caseTitle({ namespace }) {
            return namespace;
        },
        async test(scope) {
            const { namespace, expected } = scope.parameters;
            scope.assert.deepEqual(await resolveActions(ordinaryEvidence, namespace), [ expected ]);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'omits commands for non-default execution settings',
        cases: unsupportedRequests,
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const run = followUpRun([ followUpWork ], scope.parameters.request);
            scope.assert.deepEqual(await resolveActions({ ...ordinaryEvidence, run }, 'test'), [ unsupported ]);
            return scope.assert.collect();
        }
    }),
    test('encodes safe runtime dimensions, variants, workloads, and filter operands', async function (scope) {
        const run = followUpRun([ runtimeWork, { ...runtimeWork, runtimes: [] } ], {});
        const result = followUpResult(runtimeWork, []);
        scope.assert.partialDeepEqual(await resolveActions({ ...ordinaryEvidence, run, result }, 'test'), [ {
            kind: 'rerun',
            runtimes: [ 'browser:webkit', 'browser.locale=en', 'cache', 'worker' ],
            filter: String.raw`title="a \"quoted\" \\ title" suite="group" params="[\"tuple\"]" workload="small"`
        } ]);
        return scope.assert.collect();
    }),
    table({
        title: 'reports why selection cannot be reproduced',
        cases: [
            {
                title: 'collision',
                available: [ followUpWork, { ...followUpWork, case: { ...followUpWork.case, title: 'LAW' } } ],
                expected: 'broader-selection'
            },
            { title: 'absent work', available: [], expected: 'missing-context' }
        ] as const,
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { available, expected } = scope.parameters;
            const run = followUpRun(available, {});
            scope.assert.partialDeepEqual(await resolveActions({ ...ordinaryEvidence, run }, 'test'), [ {
                kind: 'unavailable',
                reason: expected
            } ]);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'refuses identities that the CLI cannot safely express',
        cases: [
            {
                title: 'family variant',
                work: { ...followUpWork, familyVariant: { family: 'type-test', key: 'ts' } },
                expected: 'broader-selection'
            },
            {
                title: 'unknown file',
                work: { ...followUpWork, case: { ...followUpWork.case, file: null } },
                expected: 'unsupported-execution'
            },
            {
                title: 'empty title',
                work: { ...followUpWork, case: { ...followUpWork.case, title: ' ' } },
                expected: 'unsupported-execution'
            },
            {
                title: 'control sequence',
                work: { ...followUpWork, case: { ...followUpWork.case, title: 'case\nname' } },
                expected: 'unsupported-execution'
            }
        ] as const,
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { work, expected } = scope.parameters;
            const result = followUpResult(work, []);
            const run = followUpRun([ work ], {});
            scope.assert.partialDeepEqual(await resolveActions({ ...ordinaryEvidence, run, result }, 'test'), [ {
                kind: 'unavailable',
                reason: expected
            } ]);
            return scope.assert.collect();
        }
    }),
    test('keeps the expanded diagnostic volume in both follow-up commands', async function (scope) {
        const run = followUpRun([ followUpWork ], { diagnosticVolume: 'unbounded' });
        scope.assert.partialDeepEqual(await resolveActions({ ...witnessEvidence, run }, 'test'), [ {
            kind: 'replay-witness',
            diagnosticVolume: 'unbounded',
            fallback: { kind: 'rerun', diagnosticVolume: 'unbounded' }
        } ]);
        return scope.assert.collect();
    }),
    test('prefers the compatible failing input and keeps an exact fallback', async function (scope) {
        scope.assert.deepEqual(await resolveActions(witnessEvidence, 'test'), [ replayFollowUp.action ]);
        scope.assert.partialDeepEqual(await resolveActions(witnessEvidence, 'baseline'), [ {
            kind: 'replay-witness',
            fallback: null
        } ]);
        return scope.assert.collect();
    }),
    table({
        title: 'uses the exact rerun when witness contents cannot be replayed',
        cases: [
            { title: 'wrong length', witness: propertyCorpusEntry, sourceFilePresent: true, bytes: 43 },
            { title: 'invalid document', witness: { version: 99 }, sourceFilePresent: true, bytes: 42 },
            { title: 'missing source', witness: propertyCorpusEntry, sourceFilePresent: false, bytes: 42 },
            {
                title: 'absolute source',
                witness: { ...propertyCorpusEntry, case: { ...propertyCorpusEntry.case, file: '/laws.ts' } },
                sourceFilePresent: true,
                bytes: 42
            },
            {
                title: 'escaping source',
                witness: { ...propertyCorpusEntry, case: { ...propertyCorpusEntry.case, file: '../laws.ts' } },
                sourceFilePresent: true,
                bytes: 42
            },
            {
                title: 'unknown source',
                witness: { ...propertyCorpusEntry, case: { ...propertyCorpusEntry.case, file: null } },
                sourceFilePresent: true,
                bytes: 42
            },
            {
                title: 'different work',
                witness: { ...propertyCorpusEntry, case: { ...propertyCorpusEntry.case, title: 'another' } },
                sourceFilePresent: true,
                bytes: 42
            },
            { title: 'missing simulation owner', witness: replaySimulationWitness, sourceFilePresent: true, bytes: 42 }
        ],
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            scope.assert.deepEqual(
                await resolveActions({ ...witnessEvidence, ...scope.parameters }, 'test'),
                [ followUpRerun ]
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'ignores unusable artifact references',
        cases: [
            { ...completeWitness, path: 'witness\n.json' },
            { ...completeWitness, completion: { kind: 'incomplete', reason: 'interrupted' } },
            { kind: 'json', byteLength: 1, value: null }
        ] as const,
        caseTitle(content) {
            return JSON.stringify(content);
        },
        async test(scope) {
            const result = followUpResult(followUpWork, [ witnessArtifact(scope.parameters, followUpWork) ]);
            scope.assert.deepEqual(await resolveActions({ ...ordinaryEvidence, result }, 'test'), [ followUpRerun ]);
            return scope.assert.collect();
        }
    }),
    test('resolves guidance once across delivery and persistence', async function (scope) {
        const same = await collectRunFailureFollowUp('test', followUpSource, async function resolveTwice() {
            observeFailureFollowUpPlan(ordinaryEvidence.run);
            const first = await resolveFailureFollowUp(ordinaryEvidence.result);
            const second = await resolveFailureFollowUp(ordinaryEvidence.result);
            return first === second && first[0]?.action.kind === 'rerun';
        }, files);
        scope.assert.true(same);
        return scope.assert.collect();
    }),
    table({
        title: 'omits guidance when a run lacks replayable context',
        cases: unavailableContextCases,
        caseTitle({ label }) {
            return label;
        },
        async test(scope) {
            const { run, result, source } = scope.parameters;
            const entries = await collectRunFailureFollowUp('test', source, async function resolve() {
                if (run !== null) {
                    observeFailureFollowUpPlan(run);
                }
                return await resolveFailureFollowUp(result);
            }, files);
            scope.assert.deepEqual(entries, []);
            return scope.assert.collect();
        }
    })
]);
