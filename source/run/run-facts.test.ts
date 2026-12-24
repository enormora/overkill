import { suite, test } from '@overkill-dev/test';
import type { DiagnosticVolume } from '../engine/diagnostic-volume.ts';
import { metadataCommand } from '../test-support/benchmark-report-metadata-fixture.ts';
import { createRunFacts } from './run-facts.ts';
import type { RunFacts } from './run-types.ts';

function factsForVolume(diagnosticVolume: DiagnosticVolume): RunFacts {
    const command = metadataCommand('supervised-process');
    return createRunFacts({
        benchmarkCalibration: null,
        benchmarkHost: null,
        benchmarkNormalization: null,
        benchmarkPlacement: null,
        cases: [],
        config: command.config,
        dependencies: {
            createSeed() {
                return 1n;
            },
            node: { arch: 'x64', platform: 'linux', version: '26.9.0' }
        },
        durationHistory: null,
        engine: command.engine,
        hostProcess: null,
        placementPlan: null,
        projectRoot: command.cwd,
        request: { ...command.request, diagnosticVolume },
        scheduling: 'serial',
        selectedIdentities: [],
        workerCount: null
    });
}

export const testNode = suite('Run facts', [
    test('bounded runs record the profile evidence limits', function (scope) {
        const { attachments, failureArtifacts } = factsForVolume('bounded').execution;
        scope.assert.deepEqual(
            [ attachments?.maxInlineBytes, failureArtifacts.capturedOutputBytes ],
            [ 1_048_576, 1_048_576 ]
        );
        return scope.assert.collect();
    }),
    test('unbounded runs record the expanded evidence limits', function (scope) {
        const facts = factsForVolume('unbounded');
        const { attachments, failureArtifacts } = facts.execution;
        scope.assert.equal(facts.diagnosticVolume, 'unbounded');
        scope.assert.deepEqual(
            [ attachments?.maxInlineBytes, failureArtifacts.capturedOutputBytes ],
            [ 67_108_864, 67_108_864 ]
        );
        return scope.assert.collect();
    })
]);
