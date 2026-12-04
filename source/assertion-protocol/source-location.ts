import { fileURLToPath } from 'node:url';
import type {
    KnownSourceLocation,
    NonEmptyReadonlyArray,
    ResolvableSourceLocation,
    SourceLocation,
    SourceLocationProvider
} from './assertion-node-shape.ts';

export const unknownSourceLocation: SourceLocation = {
    kind: 'unknown'
};

const stackFramePattern = /^\s*at (?:.+? \()?(?<file>.+):(?<line>\d+):(?<column>\d+)\)?$/u;

const internalModulePatterns = [
    /\/packages\/type-test\/type-table\.[cm]?[jt]s$/u,
    /\/model\/model-authoring\.[cm]?[jt]s$/u,
    /\/engine\/(?:test-body|test-node)\.[cm]?[jt]s$/u,
    /\/packages\/engine\/engine\.entry-point\.[cm]?[jt]s$/u,
    /\/packages\/test\/(?:resource-wrapper-composition|resources\.entry-point)\.[cm]?[jt]s$/u,
    /\/property\/(?:property-authoring|property-invocation)\.[cm]?[jt]s$/u,
    /\/authoring\/test-node-authoring\.[cm]?[jt]s$/u,
    /\/assertion-protocol\/source-location\.[cm]?[jt]s$/u,
    /\/run\/(?:supervisor|command-line)-runtime-assets\/(?:supervisor|command-line|\d+)\.cjs$/u,
    /\/assertion-protocol\/source-location-forwarding\.[cm]?[jt]s$/u,
    /\/assertion-protocol\/assertion-reference\.[cm]?[jt]s$/u,
    /\/engine\/assertion-facade\.[cm]?[jt]s$/u,
    /\/engine\/custom-assertion-recording\.[cm]?[jt]s$/u,
    /\/engine\/require-assertion-facade\.[cm]?[jt]s$/u,
    /\/packages\/test\/authoring-source-locations\.[cm]?[jt]s$/u,
    /\/packages\/test\/table-authoring\.[cm]?[jt]s$/u,
    /\/packages\/test\/test-authoring\.[cm]?[jt]s$/u,
    /\/packages\/test\/test\.entry-point\.[cm]?[jt]s$/u
] as const;

function normalizeStackFile(file: string): string {
    if (!file.startsWith('file:')) {
        return file;
    }

    try {
        return fileURLToPath(file);
    } catch {
        return file;
    }
}

function stackFileIsInternal(file: string): boolean {
    if (file.length === 0 || file.startsWith('node:')) {
        return true;
    }

    const normalizedFile = file.replaceAll('\\', '/');

    return internalModulePatterns.some(function patternMatches(pattern) {
        return pattern.test(normalizedFile);
    });
}

type StackFrameGroups = {
    readonly column: string;
    readonly file: string;
    readonly line: string;
};

function knownSourceLocation(file: string, line: number | null, column: number | null): KnownSourceLocation {
    if (file.length === 0) {
        throw new TypeError('Known source location file must not be empty.');
    }

    return { column, file, kind: 'known' as const, line };
}

export function ensureValidSourceLocation(location: SourceLocation): void {
    if (location.kind === 'known' && location.file.length === 0) {
        throw new TypeError('Known source location file must not be empty.');
    }
}

export function ensureKnownSourceLocation(location: SourceLocation): KnownSourceLocation | null {
    ensureValidSourceLocation(location);

    return location.kind === 'known' ? location : null;
}

function sourceLocationFromStackGroups(groups: StackFrameGroups): SourceLocation | null {
    const file = normalizeStackFile(groups.file);
    return stackFileIsInternal(file)
        ? null
        : knownSourceLocation(file, Number(groups.line), Number(groups.column));
}

function isStackFrameGroups(groups: Record<string, string | undefined>): groups is StackFrameGroups {
    return groups.file !== undefined && groups.line !== undefined && groups.column !== undefined;
}

function sourceLocationFromStackLine(line: string): SourceLocation | null {
    const groups = stackFramePattern.exec(line)?.groups;

    return groups !== undefined && isStackFrameGroups(groups)
        ? sourceLocationFromStackGroups(groups)
        : null;
}

export function sourceLocationFromStack(stack: string): SourceLocation {
    return stack.split('\n').reduce<SourceLocation | null>(function findLocation(found, line) {
        return found ?? sourceLocationFromStackLine(line);
    }, null) ?? unknownSourceLocation;
}

export function captureSourceLocation(): SourceLocationProvider {
    const stackCarrier = new Error('Overkill source location');
    let location: SourceLocation | null = null;

    return function capturedSourceLocation() {
        if (location === null) {
            location = sourceLocationFromStack(stackCarrier.stack ?? '');
        }

        return location;
    };
}

function resolveProviderSourceLocation(location: SourceLocationProvider): SourceLocation | null {
    try {
        return location();
    } catch {
        return null;
    }
}

export function resolveSourceLocation(location: ResolvableSourceLocation): SourceLocation {
    if (typeof location !== 'function') {
        ensureValidSourceLocation(location);
        return location;
    }

    const resolvedLocation = resolveProviderSourceLocation(location);

    if (resolvedLocation === null) {
        return unknownSourceLocation;
    }

    ensureValidSourceLocation(resolvedLocation);

    return resolvedLocation;
}

export function resolveSourceLocations(
    locations: NonEmptyReadonlyArray<ResolvableSourceLocation>
): NonEmptyReadonlyArray<SourceLocation> {
    const [ first, ...remaining ] = locations;
    return [ resolveSourceLocation(first), ...remaining.map(resolveSourceLocation) ];
}

export function ensureDefinitionLocations(definitionLocations: readonly ResolvableSourceLocation[]): void {
    if (definitionLocations.length === 0) {
        throw new TypeError('Test node definition locations must contain at least one location.');
    }

    for (const location of definitionLocations) {
        if (typeof location !== 'function') {
            ensureValidSourceLocation(location);
        }
    }
}
