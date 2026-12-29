import { ambientValue } from '../platform/platform.ts';
import type {
    NonEmptyReadonlyArray,
    ResolvableSourceLocation
} from './assertion-node-shape.ts';

const forwardedSourceLocations = ambientValue<readonly ResolvableSourceLocation[]>(
    Symbol.for('@overkill-dev/assertion-source-location-storage'),
    'caller'
);

function readActiveSourceLocations(): readonly ResolvableSourceLocation[] {
    return forwardedSourceLocations.read() ?? [];
}

function assertNonEmptySourceLocations(
    sourceLocations: readonly ResolvableSourceLocation[]
): asserts sourceLocations is NonEmptyReadonlyArray<ResolvableSourceLocation> {
    if (sourceLocations.length === 0) {
        throw new TypeError('Assertion source location forwarding requires at least one location.');
    }
}

export function sourceLocationsWithCurrentForwarding(
    captureLocation: () => ResolvableSourceLocation
): NonEmptyReadonlyArray<ResolvableSourceLocation> {
    const sourceLocations = [
        ...readActiveSourceLocations(),
        captureLocation()
    ];

    assertNonEmptySourceLocations(sourceLocations);

    return sourceLocations;
}

export function forwardAssertionSourceLocations<Result>(
    sourceLocations: NonEmptyReadonlyArray<ResolvableSourceLocation>,
    body: () => Result
): Result {
    assertNonEmptySourceLocations(sourceLocations);

    return forwardedSourceLocations.runWith([
        ...readActiveSourceLocations(),
        ...sourceLocations
    ], body);
}
