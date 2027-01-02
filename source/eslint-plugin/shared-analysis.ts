import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { collectFrames } from './binding-frames.ts';
import {
    analyzeOrigins,
    analyzeValues,
    observeBindingValues,
    type OriginAnalysis,
    type Query,
    type ValueObservations
} from './binding-passes.ts';
import { lexicalBindings, type LexicalBindings } from './lexical-bindings.ts';
import type { Frame } from './reaching-bindings.ts';

type Source = Readonly<TSESLint.SourceCode>;
type Visit = (node: Readonly<Tree.Node>) => void;

export type SharedAnalysis = {
    readonly root: () => Frame;
    readonly bindings: () => LexicalBindings;
    readonly origins: () => OriginAnalysis;
    readonly operandOrigins: () => OriginAnalysis;
    readonly requestValues: (query: Query) => () => ValueObservations;
};

type Traversal = {
    readonly analysis: SharedAnalysis;
    readonly hasStarted: () => boolean;
    readonly addVisitor: (visit: Visit) => void;
    readonly visit: Visit;
    readonly finish: (root: Frame) => void;
};

function computeOnce<Result>(compute: () => Result): () => Result {
    let computed: { readonly result: Result; } | null = null;
    return function readResult() {
        computed = computed ?? { result: compute() };
        return computed.result;
    };
}

function createSharedAnalysis(source: Source, root: () => Frame): SharedAnalysis {
    const requested: ValueObservations[] = [];
    const bindings = computeOnce(function indexBindings() {
        return lexicalBindings(source, false);
    });
    const settleValues = computeOnce(function analyzeRequestedValues() {
        analyzeValues(bindings(), root(), requested, null);
        return requested;
    });
    return {
        root,
        bindings,
        origins: computeOnce(function analyzeSharedOrigins() {
            return analyzeOrigins(bindings(), root(), { stableOperands: false, previousCall: null });
        }),
        operandOrigins: computeOnce(function analyzeSharedOperands() {
            return analyzeOrigins(bindings(), root(), { stableOperands: true, previousCall: null });
        }),
        requestValues(query) {
            const values = observeBindingValues(query);
            requested.push(values);
            return function readValues() {
                settleValues();
                return values;
            };
        }
    };
}

function createTraversal(source: Source): Traversal {
    const visitors: Visit[] = [];
    let started = false;
    let collected: Frame | null = null;

    function root(): Frame {
        if (collected === null) {
            throw new Error('The binding analysis needs the complete traversal of the file.');
        }
        return collected;
    }

    return {
        analysis: createSharedAnalysis(source, root),
        hasStarted() {
            return started;
        },
        addVisitor(visit) {
            visitors.push(visit);
        },
        visit(node) {
            started = true;
            for (const visitor of visitors) {
                visitor(node);
            }
        },
        finish(frame) {
            collected = frame;
        }
    };
}

const traversals = new WeakMap<Source, Traversal>();

function completeWithProgram(complete: () => void): TSESLint.RuleListener {
    return {
        onCodePathEnd(...[ , node ]: readonly [never] | readonly [TSESLint.CodePath, Tree.Node]) {
            if (node?.type === NodeType.Program) {
                complete();
            }
        }
    };
}

export function shareAnalysis(
    source: Source,
    visit: Visit | null,
    prepare: (analysis: SharedAnalysis) => () => void
): TSESLint.RuleListener {
    const active = traversals.get(source);
    const joined = active?.hasStarted() === false ? active : null;
    const traversal = joined ?? createTraversal(source);
    const complete = prepare(traversal.analysis);
    if (visit !== null) {
        traversal.addVisitor(visit);
    }
    if (joined !== null) {
        return completeWithProgram(complete);
    }
    traversals.set(source, traversal);
    return collectFrames(function finishTraversal(root) {
        traversal.finish(root);
        complete();
    }, traversal.visit);
}
