import type {
    AssertAssertionNode,
    CompositeAssertionChildNode,
    CompositeAssertionNode,
    RequireAssertionNode
} from '../assertion-protocol/assertion-node.ts';
import {
    getAssertionReferenceRecord,
    getNarrowingAssertionReferenceRecord,
    isAssertionReference,
    isNarrowingAssertionReference,
    type AssertionReferenceRecord,
    type CompositeAssertionReferenceRecord,
    type CompositeAssertionReturn,
    type NarrowingCompositeAssertionReferenceRecord,
    type ReportedComparison
} from '../assertion-protocol/assertion-reference.ts';
import type {
    AssertionSource,
    ResolvableSourceLocations
} from '../assertion-protocol/assertion-node-shape.ts';
import type { AssertionRecordingContext } from './assertion-lifetime.ts';
import { recordCompositeDiagnosticsFor, type CompositeEvidence } from './composite-diagnostic-recording.ts';
import type { PendingRecordedAssert } from './assertion-recorder.ts';
import { isTestControlError } from './test-control-error.ts';
import type { TestContractFailure } from './test-result.ts';

const expectedArgumentSlot = 1;

export type AssertAssertionSink = {
    readonly child: () => AssertionRecordingContext;
    readonly assertRecording: (operation: string) => void;
    readonly failContract: (failure: TestContractFailure) => never;
    readonly recordAssert: (assertion: AssertAssertionNode) => void;
    readonly recordPendingAssert: () => PendingRecordedAssert;
    readonly signal: AbortSignal;
};

export type RequireAssertionSink = {
    readonly child: () => AssertionRecordingContext;
    readonly assertRecording: (operation: string) => void;
    readonly failContract: (failure: TestContractFailure) => never;
    readonly recordRequire: (assertion: RequireAssertionNode) => void;
};

type CompositeAssertionNodeInput<Source extends AssertionSource> = {
    readonly sink: Pick<AssertAssertionSink, 'child'>;
    readonly annotation: string | null;
    readonly evidence: CompositeEvidence<Source>;
    readonly parameters: readonly unknown[];
    readonly record: AssertionReferenceRecord;
    readonly source: Source;
    readonly sourceLocations: ResolvableSourceLocations;
};

type PendingCompositeAssertionInput = {
    readonly annotation: string | null;
    readonly parameters: readonly unknown[];
    readonly pending: PendingRecordedAssert;
    readonly record: CompositeAssertionReferenceRecord;
    readonly resolveEvidence: (result: CompositeAssertionReturn<'assert'>) => CompositeEvidence<'assert'>;
    readonly result: Promise<CompositeAssertionReturn<'assert'>>;
    readonly sink: AssertAssertionSink;
    readonly sourceLocations: ResolvableSourceLocations;
};

type NarrowingCompositeAssertionNodeInput<Source extends AssertionSource> = {
    readonly sink: Pick<AssertAssertionSink, 'child'>;
    readonly annotation: string | null;
    readonly parameters: readonly unknown[];
    readonly record: NarrowingCompositeAssertionReferenceRecord;
    readonly source: Source;
    readonly sourceLocations: ResolvableSourceLocations;
};

type CompositeAssertionRecordingInput = {
    readonly annotation: string | null;
    readonly parameters: readonly unknown[];
    readonly record: CompositeAssertionReferenceRecord;
    readonly sink: AssertAssertionSink;
    readonly sourceLocations: ResolvableSourceLocations;
};

type AssertReferenceRecordingInput = {
    readonly annotation: string | null;
    readonly parameters: readonly unknown[];
    readonly reference: unknown;
    readonly sink: AssertAssertionSink;
    readonly sourceLocations: ResolvableSourceLocations;
};

type RequireReferenceRecordingInput = {
    readonly annotation: string | null;
    readonly parameters: readonly unknown[];
    readonly reference: unknown;
    readonly sink: RequireAssertionSink;
    readonly sourceLocations: ResolvableSourceLocations;
};

function createInvalidAssertionReferenceFailure(actual: unknown): TestContractFailure {
    return {
        actual,
        code: 'invalid-assertion-reference',
        expected: 'engine-created assertion reference',
        kind: 'test-contract',
        summary: 'Expected an engine-created assertion reference.'
    };
}

function createInvalidRequireReferenceFailure(actual: unknown): TestContractFailure {
    return {
        actual,
        code: 'invalid-require-reference',
        expected: 'narrowing assertion reference',
        kind: 'test-contract',
        summary: 'Expected a narrowing assertion reference.'
    };
}

function argumentComparison(parameters: readonly unknown[], name: string): ReportedComparison {
    return {
        actual: parameters[0],
        expected: parameters.at(expectedArgumentSlot) ?? name
    };
}

function defaultCustomSummary(name: string): string {
    return `Expected ${name} assertion to pass.`;
}

function customSummary(
    record: AssertionReferenceRecord,
    source: AssertionSource,
    annotation: string | null,
    parameters: readonly unknown[]
): string {
    if (annotation !== null) {
        return annotation;
    }

    if (record.formatSummary !== null) {
        if (record.kind === 'composite') {
            return record.formatSummary({ name: record.name, source }, ...parameters);
        }

        return record.formatSummary({ name: record.name, source }, parameters[0], ...parameters.slice(1));
    }

    return defaultCustomSummary(record.name);
}

function runCustomCallback<Result>(context: AssertionRecordingContext, callback: () => Result): Result {
    try {
        return context.run(callback);
    } finally {
        context.close('settled');
    }
}

function createCompositeAssertionNode<Source extends AssertionSource>(
    input: CompositeAssertionNodeInput<Source>
): CompositeAssertionNode<Source> {
    const { actual, expected } = input.evidence.compared ?? argumentComparison(input.parameters, input.record.name);

    return {
        actual,
        check: 'composite',
        children: input.evidence.children,
        expected,
        message: input.annotation,
        name: input.record.name,
        source: input.source,
        sourceLocations: input.sourceLocations,
        summary: input.record.formatSummary === null || input.annotation !== null
            ? customSummary(input.record, input.source, input.annotation, input.parameters)
            : runCustomCallback(input.sink.child(), function formatCustomSummary() {
                return customSummary(input.record, input.source, input.annotation, input.parameters);
            })
    };
}

function createNarrowingCompositeAssertionNode<Source extends AssertionSource>(
    input: NarrowingCompositeAssertionNodeInput<Source>
): CompositeAssertionNode<Source> {
    const passed = runCustomCallback(input.sink.child(), function evaluateNarrowingPredicate() {
        return input.record.narrows(input.parameters[0], ...input.parameters.slice(1));
    });
    const child: CompositeAssertionChildNode<Source> = {
        actual: passed,
        check: 'true',
        message: `Expected ${input.record.name} narrowing predicate to pass.`,
        source: input.source,
        sourceLocations: input.sourceLocations
    };

    return createCompositeAssertionNode({
        annotation: input.annotation,
        evidence: { children: [ child ], compared: null },
        sink: input.sink,
        parameters: input.parameters,
        record: input.record,
        source: input.source,
        sourceLocations: input.sourceLocations
    });
}

function discardRejectedComposite(input: PendingCompositeAssertionInput, error: unknown): never {
    if (isTestControlError(error)) {
        input.pending.discard();
    }
    throw error;
}

async function awaitCompositeResult(
    input: PendingCompositeAssertionInput
): Promise<CompositeAssertionReturn<'assert'>> {
    try {
        return await input.result;
    } catch (error: unknown) {
        return discardRejectedComposite(input, error);
    }
}

function resolveCompositeAssertion(
    input: PendingCompositeAssertionInput,
    resolved: CompositeAssertionReturn<'assert'>
): CompositeAssertionNode<'assert'> {
    try {
        return createCompositeAssertionNode({
            annotation: input.annotation,
            evidence: input.resolveEvidence(resolved),
            sink: input.sink,
            parameters: input.parameters,
            record: input.record,
            source: 'assert',
            sourceLocations: input.sourceLocations
        });
    } catch (error: unknown) {
        return discardRejectedComposite(input, error);
    }
}

async function recordResolvedCompositeAssertion(input: PendingCompositeAssertionInput): Promise<void> {
    const resolved = await awaitCompositeResult(input);
    input.sink.assertRecording('finish an asynchronous assertion');
    const assertion = resolveCompositeAssertion(input, resolved);
    input.pending.resolve(assertion);
}

function recordCompositeAssertion(input: CompositeAssertionRecordingInput): Promise<void> | void {
    const { result, resolveEvidence } = recordCompositeDiagnosticsFor({
        parameters: input.parameters,
        record: input.record,
        signal: input.sink.signal,
        sourceLocations: input.sourceLocations
    }, input.sink.child());

    if (!(result instanceof Promise)) {
        input.sink.recordAssert(createCompositeAssertionNode({
            annotation: input.annotation,
            evidence: resolveEvidence(result),
            sink: input.sink,
            parameters: input.parameters,
            record: input.record,
            source: 'assert',
            sourceLocations: input.sourceLocations
        }));
        return undefined;
    }

    return recordResolvedCompositeAssertion({
        annotation: input.annotation,
        parameters: input.parameters,
        pending: input.sink.recordPendingAssert(),
        record: input.record,
        result,
        resolveEvidence,
        sink: input.sink,
        sourceLocations: input.sourceLocations
    });
}

export function recordAssertReference(input: AssertReferenceRecordingInput): Promise<void> | void {
    input.sink.assertRecording('invoke a custom assertion');
    if (!isAssertionReference(input.reference)) {
        input.sink.failContract(createInvalidAssertionReferenceFailure(input.reference));
    }

    const record = getAssertionReferenceRecord(input.reference);

    if (record.kind === 'narrowing-composite') {
        input.sink.recordAssert(createNarrowingCompositeAssertionNode({
            annotation: input.annotation,
            parameters: input.parameters,
            record,
            sink: input.sink,
            source: 'assert',
            sourceLocations: input.sourceLocations
        }));
        return undefined;
    }

    return recordCompositeAssertion({
        annotation: input.annotation,
        parameters: input.parameters,
        record,
        sink: input.sink,
        sourceLocations: input.sourceLocations
    });
}

export function recordRequireReference(input: RequireReferenceRecordingInput): void {
    input.sink.assertRecording('invoke a custom requirement');
    if (!isNarrowingAssertionReference(input.reference)) {
        input.sink.failContract(
            isAssertionReference(input.reference)
                ? createInvalidRequireReferenceFailure(getAssertionReferenceRecord(input.reference).name)
                : createInvalidAssertionReferenceFailure(input.reference)
        );
    }

    const record = getNarrowingAssertionReferenceRecord(input.reference);

    input.sink.recordRequire(createNarrowingCompositeAssertionNode({
        annotation: input.annotation,
        parameters: input.parameters,
        record,
        sink: input.sink,
        source: 'require',
        sourceLocations: input.sourceLocations
    }));
}
