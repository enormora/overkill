import { AST_NODE_TYPES as NodeType, ASTUtils, TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';

type Node = Readonly<Tree.Node>;

const constantGlobals: ReadonlySet<string> = new Set([ 'undefined', 'NaN', 'Infinity' ]);

export function findConstantInitializer(
    variable: TSESLint.Scope.Variable,
    identifier: Readonly<Tree.Identifier>
): Readonly<Tree.Expression> | null {
    const [ definition ] = variable.defs;
    if (definition?.type !== TSESLint.Scope.DefinitionType.Variable) {
        return null;
    }
    const { node, parent } = definition;
    const declaredEarlier = node.range[1] <= identifier.range[0];
    const isConstParentKindAndHasMatchingIdType = parent.kind === 'const' && node.id.type === NodeType.Identifier;
    return isConstParentKindAndHasMatchingIdType && declaredEarlier ? node.init : null;
}

function isPrototypeKey(key: Readonly<Tree.Property['key']>): boolean {
    return key.type === NodeType.Identifier && key.name === '__proto__' ||
        key.type === NodeType.Literal && key.value === '__proto__';
}

function isPlainDataProperty(
    property: Readonly<Tree.Property | Tree.SpreadElement>
): property is Readonly<Tree.Property> {
    if (property.type !== NodeType.Property || property.kind !== 'init' || property.computed || property.method) {
        return false;
    }
    return !isPrototypeKey(property.key);
}

export function createConstantClassifier(source: Readonly<TSESLint.SourceCode>): (node: Node) => boolean {
    const scalarSyntax = new WeakMap<Node, boolean>();

    function getGlobalScope(): TSESLint.Scope.Scope {
        return source.getScope(source.ast);
    }

    function isScalarIdentifier(node: Readonly<Tree.Identifier>, isScalar: (node: Node) => boolean): boolean {
        const variable = ASTUtils.findVariable(getGlobalScope(), node);
        if (variable === null) {
            return false;
        }
        if (variable.defs.length === 0) {
            return constantGlobals.has(node.name) && variable.references.every(function (reference) {
                return !reference.isWrite();
            });
        }
        const init = variable.defs.length === 1 ? findConstantInitializer(variable, node) : null;
        return init !== null && isScalar(init);
    }

    function isScalarSyntax(node: Node): boolean {
        const cached = scalarSyntax.get(node);
        if (cached !== undefined) {
            return cached;
        }
        const result = match(node)
            .with({ type: NodeType.Literal }, function (literal) {
                return !Object.hasOwn(literal, 'regex');
            })
            .with({ type: NodeType.Identifier }, function (identifier) {
                return isScalarIdentifier(identifier, isScalarSyntax);
            })
            .with({ type: NodeType.UnaryExpression }, function ({ operator, argument }) {
                return operator !== 'delete' && isScalarSyntax(argument);
            })
            .with({ type: NodeType.BinaryExpression }, function ({ operator, left, right }) {
                return operator !== 'in' && operator !== 'instanceof' && isScalarSyntax(left) && isScalarSyntax(right);
            })
            .with({ type: NodeType.LogicalExpression }, function ({ left, right }) {
                return isScalarSyntax(left) && isScalarSyntax(right);
            })
            .with({ type: NodeType.ConditionalExpression }, function ({ test, consequent, alternate }) {
                return isScalarSyntax(test) && isScalarSyntax(consequent) && isScalarSyntax(alternate);
            })
            .with({ type: NodeType.TemplateLiteral }, function ({ expressions }) {
                return expressions.every(isScalarSyntax);
            })
            .with(
                { type: NodeType.TSAsExpression },
                { type: NodeType.TSInstantiationExpression },
                { type: NodeType.TSNonNullExpression },
                { type: NodeType.TSSatisfiesExpression },
                { type: NodeType.TSTypeAssertion },
                function ({ expression }) {
                    return isScalarSyntax(expression);
                }
            )
            .otherwise(function () {
                return false;
            });
        scalarSyntax.set(node, result);
        return result;
    }

    return function isConstant(node): boolean {
        return match(node)
            .with({ type: NodeType.Literal }, function () {
                return true;
            })
            .with({ type: NodeType.ArrayExpression }, function ({ elements }) {
                return elements.every(function (element) {
                    return element !== null && isConstant(element);
                });
            })
            .with({ type: NodeType.ObjectExpression }, function ({ properties }) {
                return properties.every(function (property) {
                    return isPlainDataProperty(property) && isConstant(property.value);
                });
            })
            .with(
                { type: NodeType.TSAsExpression },
                { type: NodeType.TSInstantiationExpression },
                { type: NodeType.TSNonNullExpression },
                { type: NodeType.TSSatisfiesExpression },
                { type: NodeType.TSTypeAssertion },
                function ({ expression }) {
                    return isConstant(expression);
                }
            )
            .otherwise(function (expression) {
                return isScalarSyntax(expression) && ASTUtils.getStaticValue(expression, getGlobalScope()) !== null;
            });
    };
}
