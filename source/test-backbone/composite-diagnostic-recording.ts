import {
    admitCompositeChild,
    assertCompositeChild,
    dataField,
    invalidAssertionProtocol,
    InvalidAssertionProtocolError,
    nonEmptyProtocolItems,
    protocolObject,
    type ProtocolRecord
} from '../assertion-protocol/assertion-validation.ts';
import { captureAssertion, transferAssertionObservation } from '../assertion-protocol/evaluation.ts';
import type {
    CompositeAssertionChildNode
} from '../assertion-protocol/assertion-node.ts';
import {
    captureCompositeChild,
    recordCompositeDiagnostics,
    type CompositeDiagnosticRecording,
    prepareCompositeGroup,
    isCompositeAssertionGroup,
    type CompositeAssertionReferenceRecord,
    type CompositeAssertionReturn,
    type AssertCompositeAssertionReturn,
    type ReportedComparison
} from '../assertion-protocol/assertion-reference.ts';
import type {
    AssertionSource,
    NonEmptyReadonlyArray,
    ResolvableSourceLocations
} from '../assertion-protocol/assertion-node-shape.ts';
import { observeAssertionBody, type AssertionRecordingContext } from './assertion-lifetime.ts';
import { foreignAssertionDiagnostic, foreignDiagnostic, ownAssertionDiagnostic } from './assertion-ownership.ts';
import { assertionProtocolFailure } from './assertion-protocol-failure.ts';
import type { TestContractFailure } from './test-result.ts';

type CompositeDiagnosticInput = {
    readonly parameters: readonly unknown[];
    readonly record: CompositeAssertionReferenceRecord;
    readonly signal: AbortSignal;
    readonly sourceLocations: ResolvableSourceLocations;
};

export type CompositeEvidence<Source extends AssertionSource> = {
    readonly children: NonEmptyReadonlyArray<CompositeAssertionChildNode<Source>>;
    readonly compared: ReportedComparison | null;
};

type CompositeDiagnostics = {
    readonly result: AssertCompositeAssertionReturn;
    readonly resolveEvidence: (result: CompositeAssertionReturn<'assert'>) => CompositeEvidence<'assert'>;
};

function createInvalidCompositeResultFailure(actual: unknown): TestContractFailure {
    return {
        actual: typeof actual,
        code: 'invalid-composite-result',
        expected: 'composite assertion child or group',
        kind: 'test-contract',
        summary: 'Composite assertion returned an invalid result.'
    };
}

function isPromiseLike<Source extends AssertionSource>(
    value: unknown
): value is Promise<CompositeAssertionReturn<Source>> {
    return protocolObject(value) && !Object.hasOwn(value, 'check') &&
        !isCompositeAssertionGroup(value) && typeof Reflect.get(value, 'then') === 'function';
}

function isCompositeAssertionChildNode<Source extends AssertionSource>(
    value: unknown
): value is CompositeAssertionChildNode<Source> {
    return protocolObject(value) && Object.hasOwn(value, 'check');
}

function parseGroupChildren(group: unknown): readonly [unknown, ...unknown[]] {
    if (!protocolObject(group)) {
        throw invalidAssertionProtocol('group', 'expected a protocol record');
    }
    return nonEmptyProtocolItems(dataField(group, 'children', 'group.children'), 'group.children');
}

function groupResult(group: unknown): NonEmptyReadonlyArray<CompositeAssertionChildNode<'assert'>> {
    const [ first, ...rest ] = parseGroupChildren(group);
    assertCompositeChild(first, 'assert', 'group.children[0]');
    return [
        first,
        ...rest.map(function validate(child, index) {
            assertCompositeChild(child, 'assert', `group.children[${index + 1}]`);
            return child;
        })
    ];
}

function groupComparison(group: ProtocolRecord): ReportedComparison | null {
    const compared = Object.hasOwn(group, 'compared') ? dataField(group, 'compared', 'group.compared') : null;
    if (compared === null) {
        return null;
    }
    if (!protocolObject(compared)) {
        throw invalidAssertionProtocol('group.compared', 'expected a protocol record or null');
    }
    return {
        actual: dataField(compared, 'actual', 'group.compared.actual'),
        expected: dataField(compared, 'expected', 'group.compared.expected')
    };
}

function isProtocolGroup(value: unknown): value is ProtocolRecord {
    return protocolObject(value) && isCompositeAssertionGroup(value);
}

function normalizeCompositeEvidence(
    result: unknown,
    failContract: (failure: TestContractFailure) => never
): CompositeEvidence<'assert'> {
    if (isProtocolGroup(result)) {
        try {
            return { children: groupResult(result), compared: groupComparison(result) };
        } catch (error) {
            if (!(error instanceof InvalidAssertionProtocolError)) {
                throw error;
            }
            const failure = error.diagnostic().path === 'group.children'
                ? createInvalidCompositeResultFailure(result)
                : assertionProtocolFailure(error);
            return failContract(failure);
        }
    }
    if (isCompositeAssertionChildNode<'assert'>(result)) {
        return { children: [ result ], compared: null };
    }
    return failContract(createInvalidCompositeResultFailure(result));
}

function flattenValidatedGroup(
    items: unknown,
    assertOwner: (item: unknown) => void
): NonEmptyReadonlyArray<CompositeAssertionChildNode<'assert'>> {
    const children = nonEmptyProtocolItems(items, 'group').flatMap(function prepareItem(item, index) {
        assertOwner(item);
        if (isProtocolGroup(item)) {
            const group = groupResult(item);
            group.forEach(assertOwner);
            return group;
        }
        assertCompositeChild(item, 'assert', `group[${index}]`);
        return [ item ];
    });
    const [ first, ...rest ] = children;
    if (first === undefined) {
        throw invalidAssertionProtocol('group', 'expected at least one child');
    }
    return [ first, ...rest ];
}

export function recordCompositeDiagnosticsFor(
    input: CompositeDiagnosticInput,
    context: AssertionRecordingContext
): CompositeDiagnostics {
    const asyncChildren = { pending: 0, unfinished: 0 };

    function requireDiagnosticOwner(diagnostic: unknown): void {
        if (foreignDiagnostic(diagnostic, context)) {
            context.fail(foreignAssertionDiagnostic(context.origin));
        }
    }

    function resolveEvidence(result: CompositeAssertionReturn<'assert'>): CompositeEvidence<'assert'> {
        if (asyncChildren.unfinished > 0) {
            context.fail({
                actual: asyncChildren.unfinished,
                code: 'pending-async-assertion',
                expected: 'all asynchronous diagnostic checks to settle before the custom assertion completes',
                kind: 'test-contract',
                summary: 'The custom assertion completed with pending asynchronous diagnostics.'
            });
        }
        requireDiagnosticOwner(result);
        const evidence = normalizeCompositeEvidence(result, context.fail);
        evidence.children.forEach(requireDiagnosticOwner);
        return evidence;
    }

    const recording: CompositeDiagnosticRecording = {
        assertRecording: context.assertRecording,
        beginAsync() {
            context.assertRecording('start an asynchronous assertion diagnostic');
            asyncChildren.pending += 1;
            return function finishDiagnostic() {
                asyncChildren.pending -= 1;
            };
        },
        group(group) {
            context.assertRecording('record an assertion diagnostic group');
            ownAssertionDiagnostic(group, context);
        }
    };
    const invocation = {
        [recordCompositeDiagnostics]: recording,
        message: null,
        parameters: input.parameters,
        signal: input.signal,
        source: 'assert' as const,
        sourceLocations: input.sourceLocations
    };
    Object.defineProperties(invocation, {
        [captureCompositeChild]: {
            value(child: CompositeAssertionChildNode<'assert'>) {
                context.assertRecording('record a composite assertion child');
                try {
                    const admitted = admitCompositeChild(child, 'assert', 'child');
                    captureAssertion(admitted);
                    transferAssertionObservation(admitted, child);
                    ownAssertionDiagnostic(child, context);
                } catch (error) {
                    if (!(error instanceof InvalidAssertionProtocolError)) {
                        throw error;
                    }
                    context.fail(assertionProtocolFailure(error));
                }
            }
        },
        [prepareCompositeGroup]: {
            value(items: unknown) {
                context.assertRecording('group assertion diagnostics');
                try {
                    return flattenValidatedGroup(items, requireDiagnosticOwner);
                } catch (error) {
                    if (!(error instanceof InvalidAssertionProtocolError)) {
                        throw error;
                    }
                    return context.fail(assertionProtocolFailure(error));
                }
            }
        }
    });
    function invokeCustomAssertion(): AssertCompositeAssertionReturn {
        const outcome = input.record.run(invocation);
        return isPromiseLike(outcome) ? Promise.resolve(outcome) : outcome;
    }

    function closeDiagnosticRecording(): void {
        asyncChildren.unfinished = Math.max(asyncChildren.unfinished, asyncChildren.pending);
        context.close('settled');
    }

    const result = context.run(function executeCompositeBody(): AssertCompositeAssertionReturn {
        return observeAssertionBody(invokeCustomAssertion, closeDiagnosticRecording);
    });
    return { result, resolveEvidence };
}
