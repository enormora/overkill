import { suite, test } from '@overkill-dev/test';

import { defaultFailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';
import { createReportingContext } from '../engine/reporting-context.ts';
import type { CapturedOutputArtifact } from '../engine/run-artifact.ts';
import type { RunArtifact } from '../engine/run-result.ts';
import { followUpArtifact, followUpResult, followUpWork } from '../test-support/failure-follow-up-fixture.ts';
import { limitResultOutput } from './run-evidence-rendering.ts';

const encoder = new TextEncoder();

function output(attempt: number, text: string): CapturedOutputArtifact {
    return {
        source: 'boundary-captured',
        id: {
            attempt: { index: attempt },
            familyVariant: followUpWork.familyVariant,
            runtimes: followUpWork.runtimes,
            scope: {
                kind: 'case',
                case: followUpWork.case,
                activeCases: [ followUpWork.case ],
                confidence: 'active-case'
            },
            sequence: 0,
            subtype: 'log-capture',
            workload: followUpWork.workload
        },
        payload: {
            kind: 'captured-output',
            text,
            stream: 'stdout',
            truncated: false,
            capture: 'automatic',
            completeness: 'best-effort',
            byteLength: encoder.encode(text).byteLength,
            capturedAtMicroseconds: 0
        }
    };
}

function printed(artifacts: readonly RunArtifact[]): readonly unknown[] {
    const context = createReportingContext({
        projectRoot: null,
        failureArtifacts: {
            ...defaultFailureArtifactPolicy,
            rendering: { ...defaultFailureArtifactPolicy.rendering, capturedOutputBytes: 4 }
        }
    });
    return limitResultOutput(followUpResult(followUpWork, artifacts), context).artifacts.map(
        function printedText({ payload }) {
            return payload.kind === 'captured-output' ? [ payload.text, payload.truncated ] : payload.kind;
        }
    );
}

export const testNode = suite('run evidence rendering', [
    test('prints output that exactly fills the limit without a marker', function (scope) {
        scope.assert.deepEqual(printed([ output(0, 'ab'), output(0, 'cd') ]), [ [ 'ab', false ], [ 'cd', false ] ]);
        return scope.assert.collect();
    }),
    test('marks each attempt that exceeds the shared limit once', function (scope) {
        const artifacts = [ output(0, 'abc'), output(0, 'def'), output(0, 'ghi'), output(1, 'jkl'), output(1, 'mno') ];
        scope.assert.deepEqual(printed(artifacts), [ [ 'abc', false ], [ 'd', true ], [ '', true ] ]);
        return scope.assert.collect();
    }),
    test('never splits a multi-byte character', function (scope) {
        scope.assert.deepEqual(printed([ output(0, 'a🌍') ]), [ [ 'a', true ] ]);
        return scope.assert.collect();
    }),
    test('leaves other evidence in place', function (scope) {
        scope.assert.deepEqual(printed([ followUpArtifact ]), [ 'runtime-attachment' ]);
        return scope.assert.collect();
    })
]);
