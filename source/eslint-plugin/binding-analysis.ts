import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { type BindingOrigin, isFunction, sameOrigin } from './binding-origin.ts';
import {
    type Allocation,
    allocationsOf,
    alternatives,
    bindingValues,
    joinStates,
    operandFacts,
    type OperandSlots,
    operandSlots,
    sameValue,
    type State,
    type Value,
    type Variable
} from './binding-state.ts';
import { lexicalBindings, type LexicalBindings } from './lexical-bindings.ts';
import { createFrame, type Frame, reachingBindings } from './reaching-bindings.ts';
import { createOperandIdentity, type OperandIdentity } from './operand-identity.ts';

type Node = Readonly<Tree.Node>;
type Query = (site: Node) => readonly Node[];
type PreservesCaptures = (call: Tree.CallExpression) => boolean;
type Ownership = (analysis: Pick<BindingAnalysis, 'originOf'>) => PreservesCaptures;

export type Receiver = Allocation | BindingOrigin;

export function isAllocationReceiver(receiver: Receiver): receiver is Allocation {
    return Object.hasOwn(receiver, 'type');
}

type OriginObservations = {
    readonly get: (node: Node) => BindingOrigin | null | undefined;
    readonly set: (node: Node, origin: BindingOrigin | null) => void;
};

export type BindingAnalysis = {
    readonly originsWithin: (value: Node, at: Node) => readonly BindingOrigin[];
    readonly allocationsAt: (value: Node, at: Node) => readonly Allocation[];
    readonly receiversAt: (value: Node, at: Node) => readonly Receiver[];
    readonly observed: (use: Node) => boolean;
    readonly sameStableOperands: (call: Readonly<Tree.CallExpression>) => boolean;
    readonly originOf: (use: Readonly<Tree.Node>) => BindingOrigin | null;
};

function readsOnly(variable: Readonly<Variable>): boolean {
    return variable.references.every(function (reference) {
        return !reference.isWrite();
    });
}

function scalarCapture(value: Value | undefined): Value | null {
    return value?.kind === 'origin' || value?.kind === 'key' ? value : null;
}

function agreeingValue(previous: Value | null | undefined, value: Value | null): Value | null {
    if (previous === undefined) {
        return value;
    }
    return previous !== null && value !== null && sameValue(previous, value) ? value : null;
}

type CaptureObservations = {
    readonly observe: (state: State, node: Readonly<Tree.Node>) => void;
    readonly proven: () => ReadonlyMap<Variable, Value>;
};

function observeCaptures(
    bindings: LexicalBindings,
    entry: State,
    inherited: ReadonlyMap<Variable, Value>
): CaptureObservations {
    const captures = new Map<Variable, Value | null>(inherited);
    for (const [ variable, value ] of entry.bindings) {
        if (readsOnly(variable)) {
            captures.set(variable, value);
        }
    }
    return {
        observe(state, node) {
            if (node.type === NodeType.VariableDeclarator) {
                const constants = bindings.constants.get(node) ?? [];
                for (const variable of constants) {
                    const value = scalarCapture(state.bindings.get(variable));
                    captures.set(variable, agreeingValue(captures.get(variable), value));
                }
            }
        },
        proven() {
            const result = new Map<Variable, Value>();
            for (const [ variable, value ] of captures) {
                if (value !== null) {
                    result.set(variable, value);
                }
            }
            return result;
        }
    };
}

function agreeingOrigin(
    previous: BindingOrigin | null | undefined,
    origin: BindingOrigin | null
): BindingOrigin | null {
    if (previous === undefined) {
        return origin;
    }
    return previous !== null && origin !== null && sameOrigin(previous, origin) ? origin : null;
}

type ValueFacts = {
    readonly origins: readonly BindingOrigin[];
    readonly receivers: ReadonlySet<Receiver>;
    readonly addReceiver: (receiver: Receiver) => void;
    readonly allocations: ReadonlySet<Allocation>;
    readonly addOrigin: (origin: BindingOrigin) => void;
    readonly addAllocation: (allocation: Allocation) => void;
};

function createValueFacts(): ValueFacts {
    const origins: BindingOrigin[] = [];
    const allocations = new Set<Allocation>();
    const receivers = new Set<Receiver>();
    return {
        origins,
        allocations,
        receivers,
        addReceiver(receiver) {
            receivers.add(receiver);
        },
        addOrigin(origin) {
            if (
                origins.every(function (other) {
                    return !sameOrigin(origin, other);
                })
            ) {
                origins.push(origin);
            }
        },
        addAllocation(allocation) {
            allocations.add(allocation);
        }
    };
}

function addReachableOrigins(state: State, value: Value | undefined, facts: ValueFacts): void {
    const seen = new Set<Allocation>();
    const pending = new Set([ value ]);

    function addFields(allocation: Allocation): void {
        if (!seen.has(allocation)) {
            seen.add(allocation);
            const fields = state.objects.get(allocation);
            fields?.forEach(function (field) {
                pending.add(field);
            });
        }
    }

    for (const current of pending) {
        for (const candidate of alternatives(current)) {
            if (candidate.kind === 'origin') {
                facts.addOrigin(candidate.origin);
            }
        }
        const allocations = allocationsOf(current);
        for (const allocation of allocations) {
            addFields(allocation);
        }
    }
}

function valueFacts(state: State, value: Value | undefined, facts: ValueFacts): void {
    for (const allocation of allocationsOf(value)) {
        facts.addAllocation(allocation);
        facts.addReceiver(allocation);
    }
    for (const candidate of alternatives(value)) {
        if (candidate.kind === 'origin') {
            facts.addReceiver(candidate.origin);
        }
    }
    addReachableOrigins(state, value, facts);
}

function matchingOperands(identity: OperandIdentity, call: Readonly<Tree.CallExpression>): boolean {
    const [ actual, expected ] = call.arguments;
    return actual !== undefined && expected !== undefined && identity.isRead(actual) &&
        identity.isRead(expected) && identity.same(actual, expected);
}

type OperandObservations = {
    readonly fields: OperandSlots | null;
    readonly observe: (state: State, call: Readonly<Tree.CallExpression>) => void;
    readonly sameStableOperands: BindingAnalysis['sameStableOperands'];
};

function operandObservations(enabled: boolean): OperandObservations {
    const comparisons = new Map<Readonly<Tree.CallExpression>, boolean>();
    return {
        fields: enabled ? operandSlots() : null,
        observe(state: State, call: Readonly<Tree.CallExpression>) {
            if (state.operands !== null && comparisons.get(call) !== false) {
                comparisons.set(call, matchingOperands(state.operands.identity, call));
            }
        },
        sameStableOperands(call: Readonly<Tree.CallExpression>) {
            return comparisons.get(call) === true;
        }
    };
}

function observeOrigin(
    state: State,
    node: Node,
    captures: CaptureObservations,
    origins: OriginObservations
): void {
    if (!state.trackAlternatives) {
        const value = state.expressions.get(node);
        const origin = value?.kind === 'origin' ? value.origin : null;
        origins.set(node, agreeingOrigin(origins.get(node), origin));
    }
    captures.observe(state, node);
}

type OperandCaptures = {
    readonly observe: (state: State) => void;
    readonly proven: () => OperandIdentity | null;
};

function captureOperandIdentity(
    bindings: ReadonlySet<Variable>,
    initial: OperandIdentity | null
): OperandCaptures {
    let identity: OperandIdentity | null = null;
    return {
        observe(state) {
            if (state.operands !== null) {
                const retained = state.operands.identity.retain(bindings);
                identity = identity === null ? retained : identity.join(retained);
            }
        },
        proven() {
            return identity ?? (initial === null ? null : createOperandIdentity());
        }
    };
}

type FrameCaptures = {
    readonly inherited: ReadonlyMap<Variable, Value>;
    readonly identity: OperandIdentity | null;
    readonly state: State | null;
};

type AnalysisPass = {
    readonly trackAlternatives: boolean;
    readonly preservesCaptures: PreservesCaptures | null;
};

type ExitObservations = { readonly observe: (state: State) => void; readonly join: () => State | null; };

function observeExits(): ExitObservations {
    const exits: State[] = [];
    return {
        observe(state: State) {
            if (state.trackOwnership) {
                exits.push(state);
            }
        },
        join() {
            return exits.reduce<State | null>(function mergeExits(left, right) {
                return left === null ? right : joinStates(left, right);
            }, null);
        }
    };
}

type ValueObservations = {
    readonly get: (site: Node, expression: Node) => ValueFacts | undefined;
    readonly observe: (state: State, site: Node, stage: 'after' | 'before') => void;
};

function observeBindingValues(query: Query | null): ValueObservations {
    const facts = new Map<Node, Map<Node, ValueFacts>>();

    function observeValue(state: State, site: Node, expression: Node): void {
        const values = facts.get(site) ?? new Map<Node, ValueFacts>();
        const result = values.get(expression) ?? createValueFacts();
        valueFacts(state, state.expressions.get(expression), result);
        values.set(expression, result);
        facts.set(site, values);
    }

    return {
        get(site, expression) {
            return facts.get(site)?.get(expression);
        },
        observe(state, site, stage) {
            const expressions = query?.(site);
            if (expressions === undefined) {
                return;
            }
            for (const expression of expressions) {
                const readsSite = expression === site;
                if (readsSite === (stage === 'after')) {
                    observeValue(state, site, expression);
                }
            }
        }
    };
}

function analyzeFrames(
    bindings: LexicalBindings,
    operands: OperandObservations,
    origins: OriginObservations,
    values: ValueObservations
): (frame: Frame, parent: FrameCaptures, pass: AnalysisPass) => void {
    const { fields, observe: observeOperands } = operands;

    function frameEntry(frame: Frame, parent: FrameCaptures, pass: AnalysisPass): State {
        const { identity } = parent;
        const operandState = fields === null || identity === null ? null : operandFacts(
            fields,
            identity.copy(),
            bindings.liveImports,
            { keys: new Map(), writes: [] }
        );
        const entry = bindings.entry(frame, parent.inherited, {
            trackAlternatives: pass.trackAlternatives,
            operands: operandState,
            trackOwnership: pass.preservesCaptures !== null
        });
        parent.state?.objects.forEach(function inheritFields(properties, allocation) {
            entry.setObject(allocation, bindingValues(properties));
        });
        return entry;
    }

    function analyze(frame: Frame, parent: FrameCaptures, pass: AnalysisPass): void {
        const entry = frameEntry(frame, parent, pass);
        const exits = observeExits();
        const capturedOperands = captureOperandIdentity(bindings.immutableCaptures, parent.identity);
        const captures = observeCaptures(bindings, entry, parent.inherited);
        reachingBindings(frame, entry, function apply(state, event) {
            bindings.apply(state, event, pass.preservesCaptures);
        }, {
            expression(state, node, stage) {
                if (pass.trackAlternatives) {
                    values.observe(state, node, stage);
                }
                if (stage === 'before' && node.type === NodeType.CallExpression) {
                    observeOperands(state, node);
                }
                if (stage === 'after') {
                    observeOrigin(state, node, captures, origins);
                }
            },
            finish(state) {
                capturedOperands.observe(state);
                exits.observe(state);
            }
        });
        const settled = exits.join();
        const inherited = {
            inherited: settled?.bindings ?? captures.proven(),
            identity: capturedOperands.proven(),
            state: settled
        };
        for (const child of frame.children) {
            analyze(child, inherited, pass);
        }
    }

    return analyze;
}

type AnalyzeFrame = ReturnType<typeof analyzeFrames>;
type BindingPasses = {
    readonly operandIdentity: OperandIdentity | null;
    readonly query: Query | null;
    readonly ownership: Ownership | null;
    readonly originOf: BindingAnalysis['originOf'];
};

function runBindingPasses(analyze: AnalyzeFrame, root: Frame, passes: BindingPasses): void {
    const start = { inherited: new Map<Variable, Value>(), state: null };
    analyze(
        root,
        { ...start, identity: passes.operandIdentity },
        { trackAlternatives: false, preservesCaptures: null }
    );
    if (passes.query !== null) {
        analyze(
            root,
            { ...start, identity: null },
            { trackAlternatives: true, preservesCaptures: passes.ownership?.({ originOf: passes.originOf }) ?? null }
        );
    }
}

function analyzeBindings(
    bindings: LexicalBindings,
    root: Frame,
    observation: Observation | null,
    ownership: Ownership | null
): BindingAnalysis {
    const origins = new Map<Node, BindingOrigin | null>();
    const query = observation?.query ?? null;
    const values = observeBindingValues(query);
    const operands = operandObservations(observation?.stableOperands === true);
    const analyze = analyzeFrames(bindings, operands, origins, values);
    function originOf(use: Node): BindingOrigin | null {
        return origins.get(use) ?? null;
    }

    runBindingPasses(analyze, root, {
        operandIdentity: operands.fields === null ? null : createOperandIdentity(),
        query,
        ownership,
        originOf
    });
    return {
        sameStableOperands: operands.sameStableOperands,
        observed(use) {
            return origins.has(use);
        },
        originOf,
        receiversAt(value, at) {
            return Array.from(values.get(at, value)?.receivers ?? []);
        },
        originsWithin(value, at) {
            return values.get(at, value)?.origins ?? [];
        },
        allocationsAt(value, at) {
            return Array.from(values.get(at, value)?.allocations ?? []);
        }
    };
}

const iterationTypes: ReadonlySet<NodeType> = new Set([ NodeType.ForInStatement, NodeType.ForOfStatement ]);

function isIteration(node: Readonly<Tree.Node>): node is Readonly<Tree.ForInStatement | Tree.ForOfStatement> {
    return iterationTypes.has(node.type);
}

function iterationBody(node: Readonly<Tree.Node>): Readonly<Tree.ForInStatement | Tree.ForOfStatement> | undefined {
    if (node.type === NodeType.Program) {
        return undefined;
    }
    const { parent } = node;
    return isIteration(parent) && parent.body === node ? parent : undefined;
}

function collectBindingAnalysis(
    sourceCode: Readonly<TSESLint.SourceCode>,
    complete: (analysis: BindingAnalysis) => void,
    observation: Observation | null,
    ownership: Ownership | null
): TSESLint.RuleListener {
    const frames: Frame[] = [];
    return {
        onCodePathStart(...[ path, node ]: readonly [never] | readonly [TSESLint.CodePath, Tree.Node]) {
            if (node !== undefined) {
                const frame = createFrame(path, node);
                frames.at(-1)?.addChild(frame);
                frames.push(frame);
            }
        },
        onCodePathSegmentStart(segment: TSESLint.CodePathSegment) {
            frames.at(-1)?.enter(segment);
        },
        onCodePathSegmentEnd(segment: TSESLint.CodePathSegment) {
            frames.at(-1)?.leave(segment);
        },
        '*'(node: Readonly<Tree.Node>) {
            observation?.visit(node);
            const loop = iterationBody(node);
            if (loop !== undefined) {
                frames.at(-1)?.record({ kind: 'iteration', node: loop });
            }
        },
        '*:exit'(node: Readonly<Tree.Node>) {
            if (!isFunction(node)) {
                frames.at(-1)?.record({ kind: 'expression', node });
            }
        },
        onCodePathEnd() {
            const frame = frames.pop();
            if (frame !== undefined && isFunction(frame.node)) {
                frames.at(-1)?.record({ kind: 'expression', node: frame.node });
            }
            if (frame?.node.type === NodeType.Program) {
                const bindings = lexicalBindings(sourceCode, ownership !== null);
                complete(analyzeBindings(bindings, frame, observation, ownership));
            }
        }
    };
}

type OwnershipObservation = {
    readonly query: Query | null;
    readonly visit: (node: Node) => void;
};

type Observation = OwnershipObservation & {
    readonly stableOperands: boolean;
};

export function bindingAnalysis(
    sourceCode: Readonly<TSESLint.SourceCode>,
    complete: (analysis: BindingAnalysis) => void,
    observation: Observation | null
): TSESLint.RuleListener {
    return collectBindingAnalysis(sourceCode, complete, observation, null);
}

export function observeBindingOwnership(
    sourceCode: Readonly<TSESLint.SourceCode>,
    complete: (analysis: BindingAnalysis) => void,
    observation: OwnershipObservation,
    ownership: Ownership
): TSESLint.RuleListener {
    return collectBindingAnalysis(sourceCode, complete, { ...observation, stableOperands: false }, ownership);
}
