import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import { readDiagnosticError, retainDiagnosticStack } from '../compare/diagnostic-error.ts';

export type ThrownErrorRecord = {
    readonly message: string;
    readonly name: string;
    readonly stack: string | null;
    readonly thrown: unknown;
};

export function createThrownErrorRecord(thrown: unknown): ThrownErrorRecord {
    const error = readDiagnosticError(thrown);
    if (error !== null) {
        return {
            message: boundDiagnosticText(error.message),
            name: boundDiagnosticText(error.name),
            stack: retainDiagnosticStack(error),
            thrown
        };
    }

    return {
        message: 'Test body threw a non-error value.',
        name: typeof thrown,
        stack: null,
        thrown
    };
}
