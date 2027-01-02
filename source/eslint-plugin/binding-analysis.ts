import type { TSESLint, TSESTree as Tree } from '@typescript-eslint/utils';
import type { PreviousCall } from './assertion-pair-observations.ts';
import type { BindingOrigin } from './binding-origin.ts';
import {
    analyzeOrigins,
    analyzeValues,
    observeBindingValues,
    type OriginAnalysis,
    type PreservesCaptures,
    type Query,
    type Receiver,
    type ValueObservations
} from './binding-passes.ts';
import type { Allocation } from './binding-state.ts';
import { lexicalBindings } from './lexical-bindings.ts';
import type { Frame } from './reaching-bindings.ts';
import { shareAnalysis } from './shared-analysis.ts';

type Node = Readonly<Tree.Node>;
type Source = Readonly<TSESLint.SourceCode>;
type Ownership = (analysis: Pick<OriginAnalysis, 'originOf'>) => PreservesCaptures;

type ValueAnalysis = {
    readonly originsWithin: (value: Node, at: Node) => readonly BindingOrigin[];
    readonly allocationsAt: (value: Node, at: Node) => readonly Allocation[];
    readonly receiversAt: (value: Node, at: Node) => readonly Receiver[];
};

export type BindingAnalysis = OriginAnalysis & ValueAnalysis;

type AnalyzeBindings = (analysis: BindingAnalysis, root: Frame) => void;

type OwnershipObservation = {
    readonly query: Query;
    readonly visit: (node: Node) => void;
};

type Observation = {
    readonly query: Query | null;
    readonly visit: (node: Node) => void;
    readonly stableOperands: boolean;
};

function valueAnalysis(values: ValueObservations | null): ValueAnalysis {
    return {
        receiversAt(value, at) {
            return Array.from(values?.get(at, value)?.receivers ?? []);
        },
        originsWithin(value, at) {
            return values?.get(at, value)?.origins ?? [];
        },
        allocationsAt(value, at) {
            return Array.from(values?.get(at, value)?.allocations ?? []);
        }
    };
}

export function bindingAnalysis(
    source: Source,
    complete: AnalyzeBindings,
    observation: Observation | null
): TSESLint.RuleListener {
    return shareAnalysis(source, observation?.visit ?? null, function prepare(shared) {
        const query = observation?.query ?? null;
        const readValues = query === null ? null : shared.requestValues(query);
        const readOrigins = observation?.stableOperands === true ? shared.operandOrigins : shared.origins;
        return function report() {
            complete({ ...readOrigins(), ...valueAnalysis(readValues?.() ?? null) }, shared.root());
        };
    });
}

export function observeBindingOwnership(
    source: Source,
    complete: (analysis: BindingAnalysis) => void,
    observation: OwnershipObservation,
    ownership: Ownership
): TSESLint.RuleListener {
    return shareAnalysis(source, observation.visit, function prepare(shared) {
        return function report() {
            const origins = shared.origins();
            const values = observeBindingValues(observation.query);
            analyzeValues(lexicalBindings(source, true), shared.root(), [ values ], ownership(origins));
            complete({ ...origins, ...valueAnalysis(values) });
        };
    });
}

export function observeAdjacentOperands(
    source: Source,
    complete: AnalyzeBindings,
    visit: Observation['visit'],
    previousCall: PreviousCall
): TSESLint.RuleListener {
    return shareAnalysis(source, visit, function prepare(shared) {
        return function report() {
            const origins = analyzeOrigins(shared.bindings(), shared.root(), { stableOperands: true, previousCall });
            complete({ ...origins, ...valueAnalysis(null) }, shared.root());
        };
    });
}
