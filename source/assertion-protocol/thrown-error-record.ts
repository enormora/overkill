import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import { readDiagnosticError } from '../compare/serialized-value.ts';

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
            stack: error.stack === null ? '[serialization omitted: stack-accessor]' : boundDiagnosticText(error.stack),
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
