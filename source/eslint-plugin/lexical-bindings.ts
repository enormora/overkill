import { AST_NODE_TYPES as NodeType, TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';
import { isFunction } from './binding-origin.ts';
import { emptyState, type OperandFacts, originValue, type State, type Value, type Variable } from './binding-state.ts';
import { bindIteration, bindPattern } from './binding-patterns.ts';
import { transfer } from './binding-transfer.ts';
import type { BindingEvent, Frame } from './reaching-bindings.ts';

type PreservesCaptures = (call: Tree.CallExpression) => boolean;

function namedExport(node: Readonly<Tree.ImportSpecifier>): string {
    return node.imported.type === NodeType.Identifier ? node.imported.name : node.imported.value;
}

function importValue(definition: Readonly<TSESLint.Scope.Definition>): Value | undefined {
    if (
        definition.type !== TSESLint.Scope.DefinitionType.ImportBinding ||
        definition.parent.type !== NodeType.ImportDeclaration ||
        definition.parent.importKind === 'type'
    ) {
        return undefined;
    }
    const root = { kind: 'import' as const, source: definition.parent.source.value };
    return match(definition.node)
        .with({ type: NodeType.ImportSpecifier }, function (node) {
            return node.importKind === 'type' ? undefined : originValue(root, [ namedExport(node) ]);
        })
        .with({ type: NodeType.ImportDefaultSpecifier }, function () {
            return originValue(root, [ 'default' ]);
        })
        .with({ type: NodeType.ImportNamespaceSpecifier }, function () {
            return originValue(root, []);
        })
        .otherwise(function () {
            return undefined;
        });
}

type FrameMode = {
    readonly trackAlternatives: boolean;
    readonly operands: OperandFacts | null;
    readonly trackOwnership: boolean;
};

export type LexicalBindings = {
    readonly entry: (
        frame: Frame,
        captures: ReadonlyMap<Variable, Value>,
        mode: FrameMode
    ) => State;
    readonly liveImports: ReadonlySet<Variable>;
    readonly immutableCaptures: ReadonlySet<Variable>;
    readonly apply: (state: State, event: Readonly<BindingEvent>, preservesCaptures: PreservesCaptures | null) => void;
    readonly constants: ReadonlyMap<Readonly<Tree.VariableDeclarator>, readonly Variable[]>;
};

function canIndex(variable: Readonly<Variable>): boolean {
    return variable.references.every(function (reference) {
        return reference.from.variableScope === variable.scope.variableScope || !reference.isWrite();
    });
}

function isCaptured(variable: Readonly<Variable>): boolean {
    return variable.references.some(function (reference) {
        return reference.from.variableScope !== variable.scope.variableScope;
    });
}

function initializeParameters(
    state: State,
    references: ReadonlyMap<Readonly<Tree.Node>, Variable>,
    node: Readonly<Tree.Node>
): void {
    if (isFunction(node)) {
        for (const [ index, parameter ] of node.params.entries()) {
            const value = originValue({ kind: 'parameter', owner: node, index }, []);
            bindPattern(state, references, parameter, { value, source: null });
        }
    }
}

export function lexicalBindings(sourceCode: Readonly<TSESLint.SourceCode>, trackOwnership: boolean): LexicalBindings {
    const index = {
        references: new Map<Readonly<Tree.Node>, Variable>(),
        ownershipReferences: new Map<Readonly<Tree.Node>, Variable>(),
        imports: new Map<Variable, Value>(),
        liveImports: new Set<Variable>(),
        captured: new Set<Variable>(),
        immutableCaptures: new Set<Variable>(),
        constants: new Map<Readonly<Tree.VariableDeclarator>, readonly Variable[]>(),
        declarations: new Map<Readonly<Tree.Node>, ReadonlyMap<Variable, Value>>()
    };

    function indexDefinition(variable: Variable, definition: Readonly<TSESLint.Scope.Definition>): void {
        const imported = importValue(definition);
        if (imported !== undefined) {
            index.imports.set(variable, imported);
            index.liveImports.add(variable);
        }
        if (
            definition.type === TSESLint.Scope.DefinitionType.Variable &&
            definition.parent.kind === 'const' &&
            index.captured.has(variable)
        ) {
            const declared = index.constants.get(definition.node) ?? [];
            index.constants.set(definition.node, declared.concat(variable));
        }
    }

    function indexFunction(variable: Variable, definition: Readonly<TSESLint.Scope.Definition>): void {
        if (definition.type === TSESLint.Scope.DefinitionType.FunctionName && isFunction(definition.node)) {
            const frame = variable.scope.variableScope.block;
            const declared = new Map(index.declarations.get(frame));
            declared.set(variable, originValue({ kind: 'function', node: definition.node }, []));
            index.declarations.set(frame, declared);
        }
    }

    function indexCapture(variable: Variable): void {
        if (isCaptured(variable)) {
            index.captured.add(variable);
            if (
                variable.defs.some(function (definition) {
                    return definition.type === TSESLint.Scope.DefinitionType.Variable &&
                        definition.parent.kind === 'const';
                })
            ) {
                index.immutableCaptures.add(variable);
            }
        }
    }

    function indexVariable(variable: Variable): void {
        indexCapture(variable);
        for (const identifier of variable.identifiers) {
            index.references.set(identifier, variable);
        }
        for (const reference of variable.references) {
            index.references.set(reference.identifier, variable);
        }
        for (const definition of variable.defs) {
            indexDefinition(variable, definition);
            indexFunction(variable, definition);
        }
    }

    function indexOwnership(variable: Variable): void {
        for (const reference of variable.references) {
            index.ownershipReferences.set(reference.identifier, variable);
        }
        for (const identifier of variable.identifiers) {
            index.ownershipReferences.set(identifier, variable);
        }
    }

    sourceCode.scopeManager?.scopes.forEach(function (scope) {
        if (trackOwnership) {
            scope.variables.forEach(indexOwnership);
        }
        scope.variables.filter(canIndex).forEach(indexVariable);
    });

    return {
        constants: index.constants,
        immutableCaptures: index.immutableCaptures,
        liveImports: index.liveImports,
        entry(frame, inherited, mode) {
            const state = emptyState(mode.trackAlternatives, mode.operands, mode.trackOwnership);
            const declared = index.declarations.get(frame.node) ?? [];
            const entries = Array.from(index.imports).concat(Array.from(inherited), Array.from(declared));
            for (const [ variable, value ] of entries) {
                state.bindings.store(variable, value);
            }
            const references = mode.trackOwnership ? index.ownershipReferences : index.references;
            initializeParameters(state, references, frame.node);
            return state;
        },
        apply(state, event, preservesCaptures) {
            const references = state.trackOwnership ? index.ownershipReferences : index.references;
            if (event.kind === 'iteration') {
                bindIteration(state, references, event.node);
            } else {
                transfer(state, references, event.node, { captured: index.captured, preservesCaptures });
            }
        }
    };
}
