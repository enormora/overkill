import { match } from 'ts-pattern';
import type { PropertyWitnessFile } from '../test-backbone/witness-file.ts';
import { emptyPropertyCorpus, type PropertyCorpusSnapshot } from '../test-backbone/property-corpus.ts';
import {
    createRoot,
    createTestPlan,
    type TestNode,
    type DefinedReporter,
    type PropertyPolicy,
    type ExecuteExecution,
    type PropertyInvocationEvidence,
    type RunResult,
    type SerializedValue,
    type TestFailure,
    type TestOutcome
} from '../packages/engine/engine.entry-point.ts';

import { defaultPropertyPolicy } from '../engine/property-policy.ts';
import { resolveTestPlanCollectionPolicy } from '../run/run-selection.ts';
import { createTestEngine } from './create-test-engine.ts';

type PropertyExecutionRequest = {
    readonly corpus: PropertyCorpusSnapshot;
    readonly reporters: readonly DefinedReporter[];
    readonly policy: PropertyPolicy;
    readonly execution: ExecuteExecution;
    readonly seed: bigint;
};

type IntegrationPropertyExecutionRequest = PropertyExecutionRequest & { readonly testFamily: 'integration'; };
type FamilyPropertyExecutionRequest = IntegrationPropertyExecutionRequest | PropertyExecutionRequest;

export const propertyExecutionDefaults: PropertyExecutionRequest = {
    corpus: emptyPropertyCorpus,
    reporters: [],
    policy: { ...defaultPropertyPolicy, newTrials: 3, maxAutomaticEdges: 0, maxExhaustiveValues: 0 },
    execution: { mode: 'serial-in-process' },
    seed: 42n
};

export const integrationPropertyExecutionDefaults = {
    ...propertyExecutionDefaults,
    testFamily: 'integration'
} as const;

function hasReplay(
    request: PropertyExecutionRequest
): request is PropertyExecutionRequest & { readonly replay: PropertyWitnessFile; } {
    return Object.hasOwn(request, 'replay');
}

function propertyFamily(request: FamilyPropertyExecutionRequest): 'integration' | 'property' {
    return Object.hasOwn(request, 'testFamily') ? 'integration' : 'property';
}

export async function executePropertyNode(
    node: TestNode,
    request: FamilyPropertyExecutionRequest | FamilyPropertyExecutionRequest & { readonly replay: PropertyWitnessFile; }
): Promise<RunResult> {
    const plan = resolveTestPlanCollectionPolicy(
        createTestPlan(createRoot({
            title: 'properties',
            annotations: {},
            controls: {},
            children: [ node ]
        })),
        {
            testFamily: propertyFamily(request),
            propertyPolicy: request.policy,
            timeoutMilliseconds: 1000
        }
    );
    return await createTestEngine().execute(plan, {
        debug: { mode: 'off' },
        execution: request.execution,
        propertyRun: {
            ...hasReplay(request) ? { replay: request.replay } : {},
            corpus: request.corpus,
            seed: request.seed,
            projectRoot: process.cwd()
        },
        reporters: request.reporters,
        retryPolicy: null,
        runFacts: {},
        startedAt: '2026-10-26T00:00:00.000Z'
    });
}

function describeFailure(failure: TestFailure): string {
    return match(failure)
        .with({ kind: 'assertion' }, function ({ kind, checks }) {
            return `${kind}: ${
                checks
                    .map(function readSummary(check) {
                        return check.summary;
                    })
                    .join('; ')
            }`;
        })
        .with({ kind: 'body-error' }, { kind: 'cleanup-error' }, function ({ kind, error }) {
            return `${kind}: ${error.message}`;
        })
        .with({ kind: 'test-contract' }, function ({ code, summary }) {
            return `${code}: ${summary}`;
        })
        .with({ kind: 'timeout' }, function ({ kind, deadlineMilliseconds }) {
            return `${kind}: ${deadlineMilliseconds} ms`;
        })
        .with({ kind: 'resource-check' }, function ({ kind, resource }) {
            return `${kind}: ${resource}`;
        })
        .with({ kind: 'hedged-duplicate-conflict' }, function ({ kind, summary }) {
            return `${kind}: ${summary}`;
        })
        .exhaustive();
}

export function reportedFailures(outcome: TestOutcome | null | undefined): readonly string[] {
    return outcome?.kind === 'fail' ? outcome.failures.map(describeFailure) : [];
}

function firstInvocation(result: RunResult): PropertyInvocationEvidence {
    const invocation = result.perTest[0]?.property?.invocations[0];
    if (invocation === undefined) {
        throw new Error('Expected property evidence from the executed case.');
    }
    return invocation;
}

type SerializedEntries = Extract<SerializedValue, { readonly kind: 'object'; }>['entries'];

function readEntries(value: SerializedValue | undefined): SerializedEntries {
    return value?.kind === 'object' || value?.kind === 'array' ? value.entries : [];
}

function readField(value: SerializedValue | undefined, name: string): SerializedValue | undefined {
    return readEntries(value)
        .find(function hasName({ key }) {
            return key.kind === 'string' && key.value === name;
        })
        ?.value;
}

export function diagnosticReasons(result: RunResult): readonly string[] {
    return firstInvocation(result).diagnostics.map(function readReason({ reason }) {
        return reason;
    });
}

export function retainedAssertionSummaries(result: RunResult): readonly unknown[] {
    const assertions = readField(firstInvocation(result).retained?.failure, 'assertions');
    return readEntries(readField(assertions, 'checks')).map(function readSummary({ value }) {
        const summary = readField(value, 'summary');
        return summary?.kind === 'string' ? summary.value : summary;
    });
}
