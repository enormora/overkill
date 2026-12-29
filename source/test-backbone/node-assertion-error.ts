import { isNativeDiagnosticError, readDiagnosticError } from '../compare/diagnostic-error.ts';
import type {
    CompositeAssertionNode,
    ForeignAssertionNode
} from '../assertion-protocol/assertion-node.ts';
import type {
    ResolvableSourceLocation,
    SourceLocation
} from '../assertion-protocol/assertion-node-shape.ts';
import {
    resolveSourceLocation,
    sourceLocationFromStack
} from '../assertion-protocol/source-location.ts';
import { createThrownErrorRecord } from '../assertion-protocol/thrown-error-record.ts';

function assertionErrorSourceLocation(error: unknown, fallback: SourceLocation): SourceLocation {
    const record = readDiagnosticError(error);
    if (record !== null && record.stack !== null) {
        const location = sourceLocationFromStack(record.stack);

        return location.kind === 'known' ? location : fallback;
    }

    return fallback;
}

export function isNodeAssertionError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null || Array.isArray(error)) {
        return false;
    }

    return Reflect.get(error, 'code') === 'ERR_ASSERTION' &&
        (Reflect.get(error, 'name') === 'AssertionError' || isNativeDiagnosticError(error));
}

export function nodeAssertionErrorFailure(
    error: unknown,
    fallbackLocation: ResolvableSourceLocation
): CompositeAssertionNode<'assert'> {
    const sourceLocation = assertionErrorSourceLocation(error, resolveSourceLocation(fallbackLocation));
    const errorRecord = createThrownErrorRecord(error);
    const child: ForeignAssertionNode<'assert'> = {
        check: 'foreign',
        label: 'node:assert',
        message: null,
        result: {
            error: errorRecord,
            passed: false
        },
        source: 'assert',
        sourceLocations: [ sourceLocation ],
        summary: `node:assert: ${errorRecord.message}`
    };

    return {
        actual: 'thrown AssertionError',
        check: 'composite',
        children: [ child ],
        expected: 'node:assert pass',
        message: null,
        name: 'node:assert',
        source: 'assert',
        sourceLocations: [ sourceLocation ],
        summary: child.summary
    };
}
