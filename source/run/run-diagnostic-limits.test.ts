import { suite, test } from '@overkill-dev/test';
import { defaultFailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';
import { defaultAttachmentLimits } from '../test-backbone/runtime-attachment.ts';
import { planningInput } from '../test-support/benchmark-plan-input.ts';
import { defaultIntegrationProfile, defaultMicrotestProfile } from '../test-support/run-command-factory.ts';
import { resolveDiagnosticLimits } from './run-profile-facts.ts';

const expandedAttachments = {
    maxArtifactBytes: Number.MAX_SAFE_INTEGER,
    maxInlineBytes: 67_108_864,
    maxScopeAttachments: 100,
    maxScopeBytes: Number.MAX_SAFE_INTEGER,
    maxTranscriptBodyBytes: 67_108_864
};

export const testNode = suite('Run diagnostic limits', [
    test('bounded runs keep the profile limits', function (scope) {
        const profile = { ...defaultIntegrationProfile({}), attachments: defaultAttachmentLimits };
        scope.assert.deepEqual(resolveDiagnosticLimits('bounded', profile), {
            attachments: defaultAttachmentLimits,
            failureArtifacts: profile.failureArtifacts
        });
        return scope.assert.collect();
    }),
    test('unbounded runs raise failure evidence to the safety ceilings', function (scope) {
        const profile = { ...defaultMicrotestProfile(), failureArtifacts: defaultFailureArtifactPolicy };
        scope.assert.deepEqual(resolveDiagnosticLimits('unbounded', profile).failureArtifacts, {
            capturedOutputBytes: 67_108_864,
            debugRecordingBytes: 67_108_864,
            rendering: { capturedOutputBytes: 1_048_576, diffLines: 100, valueBytes: 8192 },
            serialization: {
                arrayEntries: 4096,
                depth: 64,
                objectEntries: 4096,
                operandBytes: 4_194_304,
                stringBytes: 65_536,
                visitedNodes: 16_384
            }
        });
        return scope.assert.collect();
    }),
    test('unbounded runs leave a higher profile limit in place', function (scope) {
        const configured = 134_217_728;
        const profile = {
            ...defaultIntegrationProfile({}),
            attachments: {
                ...defaultAttachmentLimits,
                maxInlineBytes: configured,
                maxTranscriptBodyBytes: configured
            },
            failureArtifacts: {
                ...defaultFailureArtifactPolicy,
                capturedOutputBytes: configured,
                debugRecordingBytes: configured,
                serialization: { ...defaultFailureArtifactPolicy.serialization, stringBytes: configured }
            }
        };
        const { attachments, failureArtifacts } = resolveDiagnosticLimits('unbounded', profile);
        scope.assert.deepEqual(
            [
                attachments?.maxInlineBytes,
                attachments?.maxTranscriptBodyBytes,
                failureArtifacts.capturedOutputBytes,
                failureArtifacts.debugRecordingBytes,
                failureArtifacts.serialization.stringBytes
            ],
            [ configured, configured, configured, configured, configured ]
        );
        return scope.assert.collect();
    }),
    test('unbounded integration attachments keep their count limit', function (scope) {
        const profile = { ...defaultIntegrationProfile({}), attachments: defaultAttachmentLimits };
        scope.assert.deepEqual<unknown, unknown>(
            resolveDiagnosticLimits('unbounded', profile).attachments,
            expandedAttachments
        );
        return scope.assert.collect();
    }),
    test('unbounded benchmarks expand their attachments', function (scope) {
        const profile = { ...planningInput().profile, attachments: defaultAttachmentLimits };
        scope.assert.deepEqual<unknown, unknown>(
            resolveDiagnosticLimits('unbounded', profile).attachments,
            expandedAttachments
        );
        return scope.assert.collect();
    }),
    test('microtests have no attachment limits to expand', function (scope) {
        scope.assert.equal(resolveDiagnosticLimits('unbounded', defaultMicrotestProfile()).attachments, null);
        return scope.assert.collect();
    })
]);
