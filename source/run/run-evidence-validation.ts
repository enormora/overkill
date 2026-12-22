import { diagnosticVolumeSchema } from '../engine/diagnostic-volume.ts';
import { parseDebugRequest, runDebugRequestSchema } from './run-debug.ts';
import { invalidRequest } from './run-errors.ts';
import type { RunEvidenceRequest } from './run-request-types.ts';

function validateRunDebugRequest(request: RunEvidenceRequest): void {
    const debug = runDebugRequestSchema.safeParse(request.debug);
    if (!debug.success) {
        invalidRequest(debug.error.message);
    }
    try {
        parseDebugRequest(request.debug.mode === 'all', request.debug.selectors);
    } catch (error: unknown) {
        invalidRequest(error instanceof Error ? error.message : String(error));
    }
}

function validateDiagnosticVolume(request: RunEvidenceRequest): void {
    if (!diagnosticVolumeSchema.safeParse(request.diagnosticVolume).success) {
        invalidRequest('Diagnostic volume must be "bounded" or "unbounded".');
    }
}

export function validateRunEvidenceRequest(request: RunEvidenceRequest): void {
    validateRunDebugRequest(request);
    validateDiagnosticVolume(request);
}
