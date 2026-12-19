import { z } from 'zod';

import { durationMetadataSchema } from '../run-record-header.ts';

export const durationObservationSchema = z
    .strictObject({
        durationMicroseconds: z.number().check(z.nonnegative()),
        metadata: durationMetadataSchema,
        observedAt: z.iso.datetime({ offset: true })
    })
    .readonly();
