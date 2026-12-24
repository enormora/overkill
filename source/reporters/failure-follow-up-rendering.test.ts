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
        const [ replay = '', run = '' ] = failureFollowUpLines([ replayFollowUp, benchmark ]);
        scope.assert.includes(replay, "overkill replay-witness '/project/witness.json'");
        scope.assert.includes(run, String.raw`overkill bench run '/project/file'\''s test.ts'`);
        scope.assert.includes(
            run,
            "--filter 'title=\"has $HOME\"' --runtime 'cache' --runtime 'browser:chromium'"
        );
        scope.assert.includes(run, "--seed '42' --config '/project/overkill.config.ts' --profile 'integration'");
        return scope.assert.collect();
    }),
    test('repeats the unbounded diagnostics flag only for a run that used it', function (scope) {
        const [ bounded = '', unbounded = '' ] = failureFollowUpLines([
            { ...replayFollowUp, action: followUpRerun },
            { ...replayFollowUp, action: { ...followUpRerun, diagnosticVolume: 'unbounded' } }
        ]);
        scope.assert.false(bounded.includes('--unbounded-diagnostics'));
        scope.assert.includes(unbounded, "--profile 'integration' --unbounded-diagnostics");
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
        scope.assert.equal(lines.length, 1);
        scope.assert.includes(lines[0] ?? '', 'selector matches all matching variants');
        scope.assert.false(lines[0]?.includes('POSIX sh'));
        return scope.assert.collect();
    }),
    test('bounds references and preserves file, omitted, and inline evidence metadata', function (scope) {
        const inline = witnessArtifact({ kind: 'json', byteLength: 4, value: null }, followUpWork);
        const omitted = witnessArtifact({ kind: 'omitted', reason: 'byte-limit', limit: 1 }, followUpWork);
        const result = followUpResult(followUpWork, [ followUpArtifact, inline, omitted, followUpArtifact ]);
        const [ file = '', json = '', lost = '', remaining ] = failureArtifactReferenceLines(result);
        scope.assert.includes(file, 'attempt 0: witness "property-witness" "witness.json" (complete)');
        scope.assert.true(json.endsWith('attempt 0: witness "property-witness"'));
        scope.assert.includes(lost, 'omitted: byte-limit');
        scope.assert.true(remaining?.startsWith('1 artifact references omitted'));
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
        const [ reference ] = failureArtifactReferenceLines(followUpResult(followUpWork, [ artifact ]));
        scope.assert.true(reference?.endsWith('attempt 0: log-capture'));
        scope.assert.false(reference?.includes('do not inline'));
        return scope.assert.collect();
    })
]);
