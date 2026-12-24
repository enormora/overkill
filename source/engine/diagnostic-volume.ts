import { z } from 'zod/v4';

export const diagnosticVolumeSchema = z.enum([ 'bounded', 'unbounded' ]);
export type DiagnosticVolume = z.output<typeof diagnosticVolumeSchema>;

export function combineDiagnosticVolumes(volumes: readonly DiagnosticVolume[]): DiagnosticVolume {
    return volumes.includes('unbounded') ? 'unbounded' : 'bounded';
}
