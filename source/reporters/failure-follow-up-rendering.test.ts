import { suite, test } from '@overkill-dev/test';

import type { CapturedOutputArtifact } from '../engine/run-artifact.ts';
import {
    followUpArtifact,
    followUpResult,
    followUpRerun,
    followUpWork,
    replayFollowUp,
    witnessArtifact
} from '../test-support/failure-follow-up-fixture.ts';
import type { FailureFollowUp } from '../engine/run-result.ts';
import { failureArtifactReferenceLines, failureFollowUpLines } from './failure-follow-up-rendering.ts';

export const testNode = suite('failure follow-up rendering', [
    test('quotes configured benchmark arguments and witness paths for the shell', function (scope) {
        const benchmark: FailureFollowUp = {
            ...replayFollowUp,
            action: {
                ...followUpRerun,
                command: 'bench',
                file: "/project/file's test.ts",
                runtimes: [ 'cache', 'browser:chromium' ],
                filter: 'title="has $HOME"'
            }
        };
        scope.assert.deepEqual(failureFollowUpLines([ replayFollowUp, benchmark ]), [
            "Replay retained input [\"laws.ts\",[],\"law\",null] (POSIX sh): cd '/project' && overkill replay-witness '/project/witness.json' --config '/project/overkill.config.ts' --profile 'integration'",
            [
                'Rerun work ["laws.ts",[],"law",null] (POSIX sh): cd \'/project\' &&',
                String.raw`overkill bench run '/project/file'\''s test.ts' --filter 'title="has $HOME"'`,
                "--runtime 'cache' --runtime 'browser:chromium' --seed '42'",
                "--config '/project/overkill.config.ts' --profile 'integration'"
            ]
                .join(' ')
        ]);
        return scope.assert.collect();
    }),
    test('repeats the unbounded diagnostics flag only for a run that used it', function (scope) {
        const lines = failureFollowUpLines([
            { ...replayFollowUp, action: followUpRerun },
            { ...replayFollowUp, action: { ...followUpRerun, diagnosticVolume: 'unbounded' } }
        ]);
        scope.assert.deepEqual(lines, [
            "Rerun work [\"laws.ts\",[],\"law\",null] (POSIX sh): cd '/project' && overkill run '/project/laws.ts' --filter 'title=\"law\"' --seed '42' --config '/project/overkill.config.ts' --profile 'integration'",
            "Rerun work [\"laws.ts\",[],\"law\",null] (POSIX sh): cd '/project' && overkill run '/project/laws.ts' --filter 'title=\"law\"' --seed '42' --config '/project/overkill.config.ts' --profile 'integration' --unbounded-diagnostics"
        ]);
        return scope.assert.collect();
    }),
    test('labels a broader scope without emitting a shell command', function (scope) {
        const lines = failureFollowUpLines([
            { ...replayFollowUp, action: { kind: 'unavailable', reason: 'missing-context', scope: null } },
            {
                ...replayFollowUp,
                action: { kind: 'unavailable', reason: 'broader-selection', scope: 'all matching variants' }
            }
        ]);
        scope.assert.deepEqual(lines, [
            'Rerun unavailable for ["laws.ts",[],"law",null]: selector matches all matching variants'
        ]);
        return scope.assert.collect();
    }),
    test('bounds references and preserves file, omitted, and inline evidence metadata', function (scope) {
        const inline = witnessArtifact({ kind: 'json', byteLength: 4, value: null }, followUpWork);
        const omitted = witnessArtifact({ kind: 'omitted', reason: 'byte-limit', limit: 1 }, followUpWork);
        const result = followUpResult(followUpWork, [ followUpArtifact, inline, omitted, followUpArtifact ]);
        scope.assert.deepEqual(failureArtifactReferenceLines(result), [
            'artifact ["laws.ts",[],"law",null] attempt 0: witness "property-witness" "witness.json" (complete)',
            'artifact ["laws.ts",[],"law",null] attempt 0: witness "property-witness"',
            'artifact ["laws.ts",[],"law",null] attempt 0: witness "property-witness" (omitted: byte-limit)',
            '1 artifact references omitted for ["laws.ts",[],"law",null]'
        ]);
        return scope.assert.collect();
    }),
    test('keeps captured output as a reference without inlining its text', function (scope) {
        const artifact: CapturedOutputArtifact = {
            source: 'boundary-captured',
            id: { ...followUpArtifact.id, subtype: 'log-capture' },
            payload: {
                kind: 'captured-output',
                text: 'do not inline',
                stream: 'stdout',
                truncated: true,
                capture: 'automatic',
                completeness: 'best-effort',
                byteLength: 13,
                capturedAtMicroseconds: 0
            }
        };
        scope.assert.deepEqual(
            failureArtifactReferenceLines(followUpResult(followUpWork, [ artifact ])),
            [
                'artifact ["laws.ts",[],"law",null] attempt 0: log-capture'
            ]
        );
        return scope.assert.collect();
    })
]);
