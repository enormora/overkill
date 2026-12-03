import { suite, table, test } from '@overkill-dev/test';

import type { FailureFollowUp, FailureFollowUpAction } from '../engine/run-result.ts';
import {
    completeWitness,
    followUpArtifact,
    followUpFiles,
    followUpResult,
    followUpRerun,
    followUpWork,
    replayFollowUp,
    witnessArtifact
} from '../test-support/failure-follow-up-fixture.ts';
import { propertyCorpusEntry } from '../test-support/property-corpus.ts';
import { replaySimulationWitness } from '../test-support/witness-replay-preparation.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { recordedRunResult } from './run-record-result.ts';
import { resolveRetainedFollowUp } from './retained-failure-follow-up.ts';
import type { RunInspectionArtifact } from './run-inspection-types.ts';

const usableFiles = [ 'config', 'source', 'witness', 'directory' ] as const;
const available = { artifact: followUpArtifact, availability: 'available', files: [] } as const;
const failed = recordedRunResult(followUpResult(followUpWork, []));
const unavailable = { kind: 'unavailable', reason: 'missing-context', scope: null } as const;
const rerun = { workId: followUpWork, attempt: { index: 0 }, action: followUpRerun };

type RetainedCase = {
    readonly label: string;
    readonly artifacts: readonly RunInspectionArtifact[];
    readonly document: unknown;
    readonly present: Parameters<typeof followUpFiles>[0];
    readonly bytes: number;
    readonly expected: FailureFollowUpAction;
};

const witnessCases: readonly RetainedCase[] = [
    {
        label: 'available property witness',
        artifacts: [ available ],
        document: propertyCorpusEntry,
        present: usableFiles,
        bytes: 42,
        expected: replayFollowUp.action
    },
    {
        label: 'available simulation witness',
        artifacts: [ available ],
        document: replaySimulationWitness,
        present: usableFiles,
        bytes: 42,
        expected: replayFollowUp.action
    },
    {
        label: 'pruned artifact',
        artifacts: [ { ...available, availability: 'pruned' } ],
        document: propertyCorpusEntry,
        present: usableFiles,
        bytes: 42,
        expected: followUpRerun
    },
    {
        label: 'removed file',
        artifacts: [ available ],
        document: propertyCorpusEntry,
        present: [ 'config', 'source', 'directory' ],
        bytes: 42,
        expected: followUpRerun
    },
    {
        label: 'different file size',
        artifacts: [ available ],
        document: propertyCorpusEntry,
        present: usableFiles,
        bytes: 43,
        expected: followUpRerun
    },
    {
        label: 'corrupt document',
        artifacts: [ available ],
        document: {},
        present: usableFiles,
        bytes: 42,
        expected: followUpRerun
    },
    {
        label: 'wrong case',
        artifacts: [ available ],
        document: { ...propertyCorpusEntry, case: { ...propertyCorpusEntry.case, title: 'other' } },
        present: usableFiles,
        bytes: 42,
        expected: followUpRerun
    },
    {
        label: 'different runtime',
        artifacts: [ available ],
        document: {
            ...propertyCorpusEntry,
            runtimes: [ { name: 'other', variantId: null, dimensions: {}, scenarios: {} } ]
        },
        present: usableFiles,
        bytes: 42,
        expected: followUpRerun
    },
    {
        label: 'incomplete artifact',
        artifacts: [ {
            ...available,
            artifact: witnessArtifact(
                { ...completeWitness, completion: { kind: 'incomplete', reason: 'interrupted' } },
                followUpWork
            )
        } ],
        document: propertyCorpusEntry,
        present: usableFiles,
        bytes: 42,
        expected: followUpRerun
    },
    {
        label: 'different artifact path',
        artifacts: [ {
            ...available,
            artifact: witnessArtifact({ ...completeWitness, path: 'other.json' }, followUpWork)
        } ],
        document: propertyCorpusEntry,
        present: usableFiles,
        bytes: 42,
        expected: followUpRerun
    },
    {
        label: 'inline artifact',
        artifacts: [ {
            ...available,
            artifact: witnessArtifact({ kind: 'json', byteLength: 4, value: null }, followUpWork)
        } ],
        document: propertyCorpusEntry,
        present: usableFiles,
        bytes: 42,
        expected: followUpRerun
    },
    {
        label: 'missing config',
        artifacts: [ available ],
        document: propertyCorpusEntry,
        present: [ 'source', 'witness', 'directory' ],
        bytes: 42,
        expected: unavailable
    },
    {
        label: 'missing working directory',
        artifacts: [ available ],
        document: propertyCorpusEntry,
        present: [ 'config', 'source', 'witness' ],
        bytes: 42,
        expected: unavailable
    },
    {
        label: 'both witness and source removed',
        artifacts: [],
        document: propertyCorpusEntry,
        present: [ 'directory', 'config' ],
        bytes: 42,
        expected: unavailable
    }
];

export const testNode = suite('retained failure follow-up', [
    table({
        title: 'validates stored witness and rerun references',
        cases: witnessCases,
        caseTitle({ label }) {
            return label;
        },
        async test(scope) {
            const { artifacts, document, present, bytes, expected } = scope.parameters;
            const actions = await resolveRetainedFollowUp(
                [ replayFollowUp ],
                failed,
                artifacts,
                followUpFiles(present, document, bytes)
            );
            scope.assert.deepEqual(actions, [ { ...replayFollowUp, action: expected } ]);
            return scope.assert.collect();
        }
    }),
    test('checks stored rerun paths and preserves a broader selection explanation', async function (scope) {
        const explanatory: FailureFollowUp = {
            ...rerun,
            action: { kind: 'unavailable', reason: 'broader-selection', scope: 'all matching runtime variants' }
        };
        const relative = { ...rerun, action: { ...followUpRerun, configPath: 'overkill.config.ts' } };
        const actions = await resolveRetainedFollowUp(
            [ rerun, relative, explanatory ],
            failed,
            [],
            followUpFiles(usableFiles, propertyCorpusEntry, 42)
        );
        scope.assert.deepEqual(actions, [ rerun, { ...relative, action: unavailable }, explanatory ]);
        return scope.assert.collect();
    }),
    test('drops stale attempt guidance and reports missing witness without a fallback', async function (scope) {
        const { action } = replayFollowUp;
        if (action.kind !== 'replay-witness') {
            throw new Error('Expected witness follow-up.');
        }
        const noFallback = { ...replayFollowUp, action: { ...action, fallback: null } };
        const wrongAttempt = { ...rerun, attempt: { index: 1 } };
        const actions = await resolveRetainedFollowUp(
            [ noFallback, wrongAttempt ],
            failed,
            [],
            followUpFiles(usableFiles, propertyCorpusEntry, 42)
        );
        scope.assert.deepEqual(actions, [ { ...noFallback, action: unavailable } ]);
        return scope.assert.collect();
    }),
    test('loses guidance for recovered work', async function (scope) {
        const recovered = recordedRunResult(runResultFactory.build({
            perTest: [ { id: followUpWork.case, workId: followUpWork, verdict: 'pass', outcome: { kind: 'pass' } } ]
        }));
        const actions = await resolveRetainedFollowUp(
            [ replayFollowUp ],
            recovered,
            [ available ],
            followUpFiles(usableFiles, propertyCorpusEntry, 42)
        );
        scope.assert.deepEqual(actions, []);
        return scope.assert.collect();
    })
]);
