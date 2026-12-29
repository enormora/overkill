import { z } from 'zod/v4';
import { diagnosticVolumeSchema } from '../engine/diagnostic-volume.ts';
import { defaultAttachmentLimits } from '../test-backbone/runtime-attachment.ts';

export const recordedDiagnosticVolumeSchema = diagnosticVolumeSchema.default('bounded');

export const recordedAttachmentLimitsSchema = z.object({
    maxInlineBytes: z.number(),
    maxArtifactBytes: z.number(),
    maxScopeBytes: z.number(),
    maxScopeAttachments: z.number(),
    maxTranscriptBodyBytes: z.number().default(defaultAttachmentLimits.maxTranscriptBodyBytes)
});
