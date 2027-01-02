import type {
    CompositeAssertionChildNode
} from './assertion-node.ts';
import type {
    AssertionSource,
    NonEmptyReadonlyArray,
    ResolvableSourceLocations
} from './assertion-node-shape.ts';

export const recordCompositeDiagnostics = Symbol.for('@overkill-dev/record-composite-diagnostics/v1');

export type CompositeDiagnosticRecording<Source extends AssertionSource = 'assert'> = {
    readonly assertRecording: (operation: string) => void;
    readonly beginAsync: () => () => void;
    readonly group: (group: CompositeAssertionGroup<Source>) => void;
};

export const captureCompositeChild = Symbol.for('@overkill-dev/capture-composite-child/v1');

export const prepareCompositeGroup = Symbol.for('@overkill-dev/prepare-composite-group/v1');

const assertionReferenceIdentity: unique symbol = Symbol.for('OverkillAssertionReference');
const assertionReferenceRecordIdentity: unique symbol = Symbol.for('OverkillAssertionReferenceRecord');
const compositeGroupIdentity: unique symbol = Symbol.for('OverkillCompositeGroup');

export type CompositeAssertionSummaryContext = {
    readonly name: string;
    readonly source: AssertionSource;
};

export type ReportedComparison = {
    readonly actual: unknown;
    readonly expected: unknown;
};

export type CompositeAssertionGroup<Source extends AssertionSource = AssertionSource> = {
    readonly [compositeGroupIdentity]: true;
    readonly compared: ReportedComparison | null;
    readonly children: NonEmptyReadonlyArray<CompositeAssertionChildNode<Source>>;
};

type CompositeAssertionReturnByKind<Source extends AssertionSource> = {
    readonly child: CompositeAssertionChildNode<Source>;
    readonly group: CompositeAssertionGroup<Source>;
};

export type CompositeAssertionReturn<Source extends AssertionSource = AssertionSource> = CompositeAssertionReturnByKind<
    Source
>[keyof CompositeAssertionReturnByKind<Source>];

type PromiseCompositeAssertionReturn = Promise<CompositeAssertionReturn<'assert'>>;

export type AssertCompositeAssertionReturn = CompositeAssertionReturn<'assert'> | PromiseCompositeAssertionReturn;

type SyncAssertionReturn = ReturnType<() => void>;

export type CompositeAssertionSummaryFormatter<Arguments extends readonly unknown[]> = (
    context: CompositeAssertionSummaryContext,
    ...parameters: Arguments
) => string;

export type NarrowingCompositeAssertionSummaryFormatter<Actual, Arguments extends readonly unknown[]> = (
    context: CompositeAssertionSummaryContext,
    actual: Actual,
    ...parameters: Arguments
) => string;

export type CompositeAssertionRunnerInput<
    Arguments extends readonly unknown[],
    Source extends AssertionSource
> = {
    readonly message: string | null;
    readonly parameters: Arguments;
    readonly signal: AbortSignal;
    readonly source: Source;
    readonly sourceLocations: ResolvableSourceLocations;
};

export type CompositeAssertionReferenceRecord<
    Arguments extends readonly unknown[] = readonly unknown[],
    Result extends AssertCompositeAssertionReturn = AssertCompositeAssertionReturn
> = {
    readonly formatSummary: CompositeAssertionSummaryFormatter<Arguments> | null;
    readonly kind: 'composite';
    readonly name: string;
    readonly run: (input: CompositeAssertionRunnerInput<Arguments, 'assert'>) => Result;
};

export type NarrowingCompositeAssertionReferenceRecord<
    Actual = unknown,
    Narrowed extends Actual = Actual,
    Arguments extends readonly unknown[] = readonly unknown[]
> = {
    readonly formatSummary: NarrowingCompositeAssertionSummaryFormatter<Actual, Arguments> | null;
    readonly kind: 'narrowing-composite';
    readonly name: string;
    readonly narrows: (actual: Actual, ...parameters: Arguments) => actual is Narrowed;
};

export type AssertionReferenceRecord = CompositeAssertionReferenceRecord | NarrowingCompositeAssertionReferenceRecord;

export type CompositeAssertionReference<
    Arguments extends readonly unknown[] = readonly unknown[],
    Result extends AssertCompositeAssertionReturn = AssertCompositeAssertionReturn
> = {
    readonly [assertionReferenceIdentity]: true;
    readonly [assertionReferenceRecordIdentity]: CompositeAssertionReferenceRecord<Arguments, Result>;
};

export type NarrowingCompositeAssertionReference<
    Actual = unknown,
    Narrowed extends Actual = Actual,
    Arguments extends readonly unknown[] = readonly unknown[]
> = {
    readonly [assertionReferenceIdentity]: true;
    readonly [assertionReferenceRecordIdentity]: NarrowingCompositeAssertionReferenceRecord<
        Actual,
        Narrowed,
        Arguments
    >;
};

export type AssertionReference = CompositeAssertionReference | NarrowingCompositeAssertionReference;

type NarrowingReferenceArguments<Actual, Arguments extends readonly unknown[]> = readonly [
    actual: Actual,
    ...parameters: Arguments
];

type ReferenceArguments<Reference> = Reference extends NarrowingCompositeAssertionReference<
    infer Actual,
    infer Narrowed,
    infer Arguments
> ? NarrowingReferenceArguments<Actual | Narrowed, Arguments>
    : never;

type ReferenceReturn<Result> = Result extends Promise<CompositeAssertionReturn<'assert'>> ? Promise<void>
    : SyncAssertionReturn;

type ReadonlyParameters<Arguments extends readonly unknown[]> = readonly [...Arguments];

export type AssertReferenceArguments<Reference> = Reference extends CompositeAssertionReference<infer Arguments>
    ? ReadonlyParameters<Arguments>
    : ReferenceArguments<Reference>;

export type AssertReferenceReturn<Reference> = Reference extends CompositeAssertionReference<
    infer Arguments,
    infer Result
> ? Arguments extends readonly unknown[] ? ReferenceReturn<Result> : never
    : SyncAssertionReturn;

function ensureAssertionName(name: string): void {
    if (name.trim().length === 0) {
        throw new TypeError('Assertion reference name must not be empty.');
    }
}

function createAssertionReference<
    Arguments extends readonly unknown[],
    Result extends AssertCompositeAssertionReturn
>(record: CompositeAssertionReferenceRecord<Arguments, Result>): CompositeAssertionReference<Arguments, Result>;
function createAssertionReference<
    Actual,
    Narrowed extends Actual,
    Arguments extends readonly unknown[]
>(
    record: NarrowingCompositeAssertionReferenceRecord<Actual, Narrowed, Arguments>
): NarrowingCompositeAssertionReference<Actual, Narrowed, Arguments>;
function createAssertionReference(record: AssertionReferenceRecord): AssertionReference {
    ensureAssertionName(record.name);

    if (record.kind === 'composite') {
        return {
            [assertionReferenceIdentity]: true,
            [assertionReferenceRecordIdentity]: record
        };
    }

    return {
        [assertionReferenceIdentity]: true,
        [assertionReferenceRecordIdentity]: record
    };
}

export function createCompositeAssertionReferenceRecord<
    Arguments extends readonly unknown[],
    Result extends AssertCompositeAssertionReturn
>(record: CompositeAssertionReferenceRecord<Arguments, Result>): CompositeAssertionReference<Arguments, Result> {
    return createAssertionReference({ ...record });
}

export function createNarrowingCompositeAssertionReferenceRecord<
    Actual,
    Narrowed extends Actual,
    Arguments extends readonly unknown[]
>(
    record: NarrowingCompositeAssertionReferenceRecord<Actual, Narrowed, Arguments>
): NarrowingCompositeAssertionReference<Actual, Narrowed, Arguments> {
    return createAssertionReference({ ...record });
}

export function getAssertionReferenceRecord(reference: AssertionReference): AssertionReferenceRecord {
    return reference[assertionReferenceRecordIdentity];
}

export function getCompositeAssertionReferenceRecord<
    Arguments extends readonly unknown[],
    Result extends AssertCompositeAssertionReturn
>(
    reference: CompositeAssertionReference<Arguments, Result>
): CompositeAssertionReferenceRecord<Arguments, Result> {
    return reference[assertionReferenceRecordIdentity];
}

export function getNarrowingAssertionReferenceRecord<
    Actual,
    Narrowed extends Actual,
    Arguments extends readonly unknown[]
>(
    reference: NarrowingCompositeAssertionReference<Actual, Narrowed, Arguments>
): NarrowingCompositeAssertionReferenceRecord<Actual, Narrowed, Arguments> {
    return reference[assertionReferenceRecordIdentity];
}

export function isAssertionReference(value: unknown): value is AssertionReference {
    return typeof value === 'object' && value !== null && Object.hasOwn(value, assertionReferenceIdentity);
}

export function isNarrowingAssertionReference(value: unknown): value is NarrowingCompositeAssertionReference {
    return isAssertionReference(value) && getAssertionReferenceRecord(value).kind === 'narrowing-composite';
}

export function isCompositeAssertionGroup<Source extends AssertionSource>(
    value: unknown
): value is CompositeAssertionGroup<Source> {
    return typeof value === 'object' && value !== null &&
        Object.getOwnPropertyDescriptor(value, compositeGroupIdentity)?.value === true;
}

export function createCompositeAssertionGroup<Source extends AssertionSource>(
    children: NonEmptyReadonlyArray<CompositeAssertionChildNode<Source>>,
    compared: ReportedComparison | null
): CompositeAssertionGroup<Source> {
    return { [compositeGroupIdentity]: true, children, compared };
}
