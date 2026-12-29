import path from 'node:path';
import { workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import type { FailureFollowUpAction, FailureRerun } from '../engine/run-result.ts';
import type { CollectedRunCaseEntry } from './collected-run-plan.ts';
import { parseRunFilterExpression } from './run-filter-grammar.ts';
import { matchesRunFilter, runtime, runtimeDimension, runtimeVariant } from './run-selection-filters.ts';
import type { ResolvedRun, RunRequest } from './run-types.ts';
import type { RunFilter } from './run-request-types.ts';

export type InvocationContext = Pick<FailureRerun, 'configPath' | 'cwd' | 'diagnosticVolume' | 'profile'>;
export type InvocationNamespace = 'baseline' | 'bench' | 'bench-calibrate' | 'test';

function quoteFilterValue(value: string): string {
    const quotedValue = value.replaceAll('\\', '\\\\').replaceAll('"', String.raw`\"`);
    return `"${quotedValue}"`;
}

export function mayRenderOperand(value: string): boolean {
    return !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
}

function caseFilter(work: WorkId): string {
    const { suite, title, params } = work.case;
    const fields = { title, suite: suite.join(' > '), params, workload: work.workload?.name };
    return Object
        .entries(fields)
        .flatMap(function includeField([ key, value ]) {
            return value === undefined || value === null || value.trim() === ''
                ? []
                : `${key}=${quoteFilterValue(value)}`;
        })
        .join(' ');
}

type RuntimeSelector = { readonly operand: string; readonly filter: RunFilter; };

function dimensionSelectors(identity: WorkId['runtimes'][number]): readonly RuntimeSelector[] {
    return Object.entries(identity.dimensions).flatMap(function encodeDimension([ dimension, value ]) {
        return dimension.trim() === '' || value.trim() === '' || /[.=]/u.test(dimension)
            ? []
            : {
                operand: `${identity.name}.${dimension}=${value}`,
                filter: runtimeDimension(identity.name, dimension, value)
            };
    });
}

function runtimeSelectors(work: WorkId): readonly RuntimeSelector[] {
    return work.runtimes.flatMap(function encodeRuntime(identity) {
        const { name, variantId } = identity;
        if (name.startsWith('-') || /[=:]/u.test(name)) {
            return [];
        }
        const variant = variantId === null || /[=:]/u.test(variantId)
            ? { operand: name, filter: runtime(name) }
            : { operand: `${name}:${variantId}`, filter: runtimeVariant(name, variantId) };
        return [ variant, ...dimensionSelectors(identity) ];
    });
}

type RerunTarget = {
    readonly run: ResolvedRun;
    readonly namespace: InvocationNamespace;
    readonly cases: readonly CollectedRunCaseEntry[];
    readonly work: WorkId;
};
type Selectors = { readonly filter: string; readonly runtimes: readonly RuntimeSelector[]; };
type RerunCommand = FailureRerun['command'];

function usesCliExecution(request: RunRequest): boolean {
    return request.execution.mode === 'profile-default' && request.capabilityRestrictions.mode === 'enabled' &&
        request.processBudgetOverrides === null && request.workers === null;
}

function usesOrdinaryDiagnostics(request: RunRequest): boolean {
    return request.baselineUpdateMode === 'none' && request.debug.mode === 'off' &&
        request.capture === 'buffered' && !request.coverage;
}

function cliCommand(target: RerunTarget): RerunCommand | null {
    if (!usesCliExecution(target.run.request) || !usesOrdinaryDiagnostics(target.run.request)) {
        return null;
    }
    if (target.namespace === 'bench') {
        return 'bench';
    }
    return target.namespace === 'test' ? 'run' : null;
}

function matchingCases(
    cases: readonly CollectedRunCaseEntry[],
    selectors: Selectors
): readonly CollectedRunCaseEntry[] {
    const filter = parseRunFilterExpression(selectors.filter);
    return cases.filter(function matches(entry) {
        const candidate = { ...entry, annotations: entry.testCase.annotations };
        return matchesRunFilter(filter, candidate) && selectors.runtimes.every(function matchesRuntime(selector) {
            return matchesRunFilter(selector.filter, candidate);
        });
    });
}

function unavailableSelection(target: RerunTarget, selectors: Selectors): FailureFollowUpAction | null {
    if (target.work.familyVariant !== null) {
        return { kind: 'unavailable', reason: 'broader-selection', scope: 'the case across family variants' };
    }
    const selected = matchingCases(target.cases, selectors);
    const targetKey = workIdentityKey(target.work);
    if (
        selected.every(function matchesWork(entry) {
            return workIdentityKey(entry.workId) !== targetKey;
        })
    ) {
        return { kind: 'unavailable', reason: 'missing-context', scope: null };
    }
    if (selected.length > 1) {
        const scope = `${selected.length} work items in ${target.work.case.file} matching ${selectors.filter}`;
        return { kind: 'unavailable', reason: 'broader-selection', scope };
    }
    return null;
}

type RerunOperands = Pick<FailureRerun, 'file' | 'filter' | 'runtimes'>;

function rerunOperands(target: RerunTarget, file: string, selectors: Selectors): RerunOperands | null {
    const absoluteFile = path.resolve(target.run.facts.environment.projectRoot, file);
    const { filter } = selectors;
    const runtimes = selectors.runtimes.map(function operand(selector) {
        return selector.operand;
    });
    return [ absoluteFile, filter, ...runtimes ].every(mayRenderOperand)
        ? { file: absoluteFile, filter, runtimes }
        : null;
}

const unsupportedExecution = { kind: 'unavailable', reason: 'unsupported-execution', scope: null } as const;

function resolveSelection(
    context: InvocationContext,
    target: RerunTarget,
    command: RerunCommand,
    file: string
): FailureFollowUpAction {
    const selectors = { filter: caseFilter(target.work), runtimes: runtimeSelectors(target.work) };
    const operands = rerunOperands(target, file, selectors);
    return operands === null
        ? unsupportedExecution
        : unavailableSelection(target, selectors) ?? {
            ...context,
            ...operands,
            kind: 'rerun',
            command,
            seed: target.run.facts.reproducibility.seed
        };
}

export function selectFailureRerun(context: InvocationContext, target: RerunTarget): FailureFollowUpAction {
    const { file, title } = target.work.case;
    const command = cliCommand(target);
    const isMissingFileOrOrDoesNotMatchesPattern = file === null || title.trim() === '' ||
        !/^\d+$/u.test(target.run.facts.reproducibility.seed);
    if (
        isMissingFileOrOrDoesNotMatchesPattern ||
        command === null
    ) {
        return unsupportedExecution;
    }
    return resolveSelection(context, target, command, file);
}
