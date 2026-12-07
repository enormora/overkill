import path from 'node:path';
import { diagnosticTextLimit, previewDiagnosticText } from '../compare/diagnostic-text.ts';
import { currentRunIdentity, withRunnerInfrastructure } from '../execution-ownership.ts';
import type {
    KnownSourceLocation,
    ResolvableSourceLocation
} from '../assertion-protocol/assertion-node-shape.ts';
import {
    ensureKnownSourceLocation,
    ensureValidSourceLocation,
    resolveSourceLocation
} from '../assertion-protocol/source-location.ts';
import { resolveFailureFollowUp } from './failure-follow-up-context.ts';
import { describeRunCompletion, type RunReport, type RunResult } from './run-result.ts';
import { resolvedFailureArtifactPolicySchema, type FailureArtifactPolicy } from './failure-artifact-policy.ts';
import { currentFailureArtifactPolicy } from './execution-observation.ts';

export type ReportingContext = {
    readonly failureArtifacts?: FailureArtifactPolicy;
    readonly relativizeLocationPath: (location: KnownSourceLocation) => string;
};

export type RenderedSourceLocations = {
    readonly details: readonly string[];
    readonly primary: string | null;
};

type ProfileReportingContextState = {
    readonly projectRoot: string | null;
    readonly failureArtifacts: FailureArtifactPolicy;
};
type ReportingContextState = ProfileReportingContextState | { readonly projectRoot: string | null; };

type LocationDetailLabels = {
    readonly final: string;
    readonly intermediate: string;
};

const secondToLastOffset = 2;

function normalizedPath(file: string): string {
    return file.replaceAll('\\', '/');
}

function pathApi(file: string): typeof path.posix {
    return path.win32.isAbsolute(file) ? path.win32 : path.posix;
}

function isAbsolutePath(file: string): boolean {
    return path.posix.isAbsolute(file) || path.win32.isAbsolute(file);
}

function isOutsideRoot(relativeFile: string): boolean {
    return relativeFile === '..' ||
        relativeFile.startsWith('../') ||
        relativeFile.startsWith('..\\') ||
        isAbsolutePath(relativeFile);
}

function rawLocationPath(location: KnownSourceLocation): string {
    ensureValidSourceLocation(location);

    return normalizedPath(location.file);
}

export function relativizeSourceLocationPath(
    location: KnownSourceLocation,
    projectRoot: string | null
): string {
    ensureValidSourceLocation(location);

    if (projectRoot === null || !isAbsolutePath(location.file) || !isAbsolutePath(projectRoot)) {
        return rawLocationPath(location);
    }

    const platformPath = pathApi(location.file);
    const relativeFile = platformPath.relative(projectRoot, location.file);

    return relativeFile.length > 0 && !isOutsideRoot(relativeFile)
        ? normalizedPath(relativeFile)
        : rawLocationPath(location);
}

function hasProfilePolicy(state: ReportingContextState): state is ProfileReportingContextState {
    return Object.hasOwn(state, 'failureArtifacts');
}

export function createReportingContext(state: ReportingContextState): ReportingContext {
    return {
        get failureArtifacts() {
            return hasProfilePolicy(state) ? state.failureArtifacts : currentFailureArtifactPolicy();
        },
        relativizeLocationPath(location) {
            return relativizeSourceLocationPath(location, state.projectRoot);
        }
    };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null;
}

function projectRootFromRunFacts(facts: unknown): string | null {
    if (!isRecord(facts)) {
        return null;
    }
    const { environment } = facts;
    if (!isRecord(environment) || typeof environment.projectRoot !== 'string') {
        return null;
    }
    return environment.projectRoot.trim().length === 0 ? null : environment.projectRoot;
}

function policyFromRunFacts(facts: unknown): FailureArtifactPolicy {
    if (!isRecord(facts) || !isRecord(facts.execution)) {
        return currentFailureArtifactPolicy();
    }
    const policy = facts.execution.failureArtifacts;
    return policy === undefined ? currentFailureArtifactPolicy() : resolvedFailureArtifactPolicySchema.parse(policy);
}

export type RunReportingContext = {
    readonly context: ReportingContext;
    readonly report: (result: RunResult) => Promise<RunReport>;
    readonly observeFacts: (facts: unknown) => void;
};

export function createRunReportingContext(): RunReportingContext {
    let observedFacts: Readonly<Record<string, unknown>> | null = null;
    let state: ProfileReportingContextState = { projectRoot: null, failureArtifacts: currentFailureArtifactPolicy() };
    return {
        async report(result) {
            const identity = currentRunIdentity();
            return {
                result,
                failureFollowUp: await withRunnerInfrastructure(async function resolveFollowUp() {
                    return await resolveFailureFollowUp(result);
                }),
                context: {
                    id: identity?.id ?? null,
                    startedAt: identity?.startedAt ?? null,
                    execution: describeRunCompletion(result.runnerErrors, 'completed'),
                    facts: observedFacts ?? result.preparationFacts
                }
            };
        },
        context: createReportingContext({
            get projectRoot() {
                return state.projectRoot;
            },
            get failureArtifacts() {
                return state.failureArtifacts;
            }
        }),
        observeFacts(facts) {
            observedFacts = isRecord(facts) ? facts : null;
            state = { projectRoot: projectRootFromRunFacts(facts), failureArtifacts: policyFromRunFacts(facts) };
        }
    };
}

const defaultDisplayedPathBytes = 8192;

function formatKnownLocation(knownLocation: KnownSourceLocation, context: ReportingContext): string {
    const limit = Math.min(
        diagnosticTextLimit(),
        context.failureArtifacts?.rendering.valueBytes ?? defaultDisplayedPathBytes
    );
    if (previewDiagnosticText(knownLocation.file, limit).truncated) {
        return '[omitted: source path exceeds display limit]';
    }
    const file = context.relativizeLocationPath(knownLocation);

    if (knownLocation.line === null) {
        return file;
    }

    if (knownLocation.column === null) {
        return `${file}:${knownLocation.line}`;
    }

    return `${file}:${knownLocation.line}:${knownLocation.column}`;
}

export function formatSourceLocation(location: ResolvableSourceLocation, context: ReportingContext): string | null {
    const projected = resolveSourceLocation(location);
    if (projected.kind === 'unknown' && projected.omission !== undefined) {
        return '[serialization omitted: source path]';
    }
    const knownLocation = ensureKnownSourceLocation(projected);

    if (knownLocation === null) {
        return null;
    }

    return formatKnownLocation(knownLocation, context);
}

function formatLocationChain(
    locations: readonly ResolvableSourceLocation[],
    context: ReportingContext,
    labels: LocationDetailLabels
): RenderedSourceLocations {
    const primaryLocation = locations[0];
    const primary = primaryLocation === undefined ? null : formatSourceLocation(primaryLocation, context);
    const details = locations.slice(1).flatMap(function renderSourceLocation(location, index) {
        const renderedLocation = formatSourceLocation(location, context);

        if (renderedLocation === null) {
            return [];
        }

        const label = index === locations.length - secondToLastOffset ? labels.final : labels.intermediate;

        return `${label} ${renderedLocation}`;
    });

    return { details, primary };
}

export function formatDefinitionLocations(
    locations: readonly ResolvableSourceLocation[],
    context: ReportingContext
): RenderedSourceLocations {
    return formatLocationChain(locations, context, { final: 'constructed at', intermediate: 'expanded at' });
}

export function formatAssertionSourceLocations(
    locations: readonly ResolvableSourceLocation[],
    context: ReportingContext
): RenderedSourceLocations {
    return formatLocationChain(locations, context, { final: 'asserted at', intermediate: 'forwarded through' });
}
