import { runResultSchema } from './run-result-schema.ts';
import { parseSerializedRunDiagnostics } from './run-record-result.ts';
import type { RunRecordResult } from './run-record-types.ts';

export const recordedRunResultSchema = runResultSchema.transform(function recorded(result): RunRecordResult {
    return {
        ...result,
        ...parseSerializedRunDiagnostics({
            resourceChecks: result.resourceChecks,
            artifacts: result.artifacts,
            perTest: result.perTest,
            runnerErrors: result.runnerErrors
        })
    };
});
