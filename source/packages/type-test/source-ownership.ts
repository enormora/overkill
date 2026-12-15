import type {
    ArrowFunction,
    FunctionExpression,
    FunctionDeclaration,
    MethodDeclaration,
    Node,
    Declaration,
    ObjectLiteralElementLike,
    CallExpression,
    SourceFile,
    Identifier,
    ObjectLiteralExpression,
    Expression,
    Block
} from 'typescript-compiler/ast';
import { resolveSourceLocation, isTableBodyOrigin, type TestBodyOrigin } from '../engine/engine.entry-point.ts';
import type { SourceAnalysis } from './source-analysis-port.ts';
import { UnsupportedEvidenceError } from './unsupported-evidence-error.ts';
import type { CompilerSyntax } from './installed-compiler.ts';
import {
    sourceSymbol,
    sourceDeclarations,
    originalSourceFile,
    immutableInitializer,
    transparentExpression,
    validateFunctionBinding
} from './source-analysis.ts';
import { typesMember } from './native-reference.ts';
import { ownsTypeTableBody } from './type-table.ts';
import { validateCallbackStorage, supportedCall } from './source-options.ts';

type ExpressionBody = ArrowFunction | FunctionExpression;
type DeclarationBody = FunctionDeclaration | MethodDeclaration;
export type SourceBody = Readonly<DeclarationBody | ExpressionBody>;
function isSourceBody(compiler: CompilerSyntax, node: Node): node is SourceBody {
    return compiler.isArrowFunction(node) || compiler.isFunctionExpression(node) ||
        compiler.isFunctionDeclaration(node) || compiler.isMethodDeclaration(node);
}
async function callbackDeclarations(
    analysis: SourceAnalysis,
    expression: Node
): Promise<readonly Declaration[]> {
    const symbol = await sourceSymbol(analysis, expression);
    return symbol === undefined ? [] : await sourceDeclarations(symbol);
}
function constantExpression(
    analysis: SourceAnalysis,
    declarations: readonly Declaration[]
): Node {
    const declaration = declarations.length === 1 ? declarations[0] : undefined;
    const initializer = declaration === undefined ? undefined : immutableInitializer(analysis, declaration);
    if (initializer === undefined) {
        throw new UnsupportedEvidenceError('Unsupported or ambiguous callback source ownership.', undefined);
    }
    return initializer;
}
async function declarationExpression(analysis: SourceAnalysis, expression: Node): Promise<Node> {
    const declarations = await callbackDeclarations(analysis, expression);
    const implementations = declarations.filter(function implemented(node) {
        return isSourceBody(analysis.compiler, node) && node.body !== undefined;
    });
    const [ implementation ] = implementations;
    if (implementation !== undefined && implementations.length === 1) {
        if (analysis.compiler.isFunctionDeclaration(implementation)) {
            await validateFunctionBinding(analysis, implementation.name ?? expression);
        }
        return implementation;
    }
    return constantExpression(analysis, declarations);
}
async function nextExpression(analysis: SourceAnalysis, node: Node): Promise<Node | undefined> {
    return transparentExpression(analysis, node) ??
        (analysis.compiler.isIdentifier(node) ? await declarationExpression(analysis, node) : undefined);
}
async function originalExpression(analysis: SourceAnalysis, initial: Node): Promise<Node> {
    let expression = initial;
    let next = await nextExpression(analysis, expression);
    const seen = new Set<Node>([ initial ]);
    while (next !== undefined) {
        if (seen.has(next)) {
            throw new UnsupportedEvidenceError('Cyclic callback source ownership.', undefined);
        }
        seen.add(next);
        expression = next;
        next = await nextExpression(analysis, expression);
    }
    return expression;
}
export async function declaredBody(analysis: SourceAnalysis, initial: Node): Promise<SourceBody> {
    let expression = initial;
    while (
        analysis.compiler.isParenthesizedExpression(expression) ||
        analysis.compiler.isExpressionWithTypeArguments(expression)
    ) {
        expression = expression.expression;
    }
    const resolved = await originalExpression(analysis, expression);
    if (isSourceBody(analysis.compiler, resolved) && resolved.body !== undefined) {
        return resolved;
    }
    throw new UnsupportedEvidenceError('Callback source is not a statically identifiable function body.', undefined);
}
async function propertyExpression(
    analysis: SourceAnalysis,
    property: ObjectLiteralElementLike
): Promise<Node> {
    if (analysis.compiler.isPropertyAssignment(property)) {
        return property.initializer;
    }
    if (analysis.compiler.isMethodDeclaration(property)) {
        return property;
    }
    if (analysis.compiler.isShorthandPropertyAssignment(property)) {
        return await declarationExpression(analysis, property);
    }
    throw new UnsupportedEvidenceError('Unsupported callback property source.', undefined);
}
async function objectField(analysis: SourceAnalysis, input: Node, field: string): Promise<Node> {
    await validateCallbackStorage(analysis, input);
    const node = await originalExpression(analysis, input);
    if (!analysis.compiler.isObjectLiteralExpression(node)) {
        throw new UnsupportedEvidenceError('Unsupported callback options expression.', undefined);
    }
    const property = node.properties.findLast(function named(entry) {
        return !analysis.compiler.isSpreadAssignment(entry) &&
            (analysis.compiler.isIdentifier(entry.name) || analysis.compiler.isStringLiteral(entry.name)) &&
            entry.name.text === field;
    });
    if (
        property !== undefined &&
        node.properties.slice(node.properties.indexOf(property) + 1).some(function uncertain(entry) {
            return analysis.compiler.isSpreadAssignment(entry) ||
                analysis.compiler.isComputedPropertyName(entry.name);
        })
    ) {
        throw new UnsupportedEvidenceError('Callback options contain a potentially overriding property.', undefined);
    }
    if (property === undefined) {
        throw new UnsupportedEvidenceError(`Callback definition has no explicit ${field} source.`, undefined);
    }
    return await propertyExpression(analysis, property);
}
async function validatedCases(analysis: SourceAnalysis, input: Node): Promise<Node> {
    const source = await objectField(analysis, input, 'cases');
    await validateCallbackStorage(analysis, source);
    return source;
}
async function tableCaseExpression(
    analysis: SourceAnalysis,
    input: Node,
    index: number
): Promise<Node> {
    const cases = await originalExpression(analysis, await validatedCases(analysis, input));
    if (!analysis.compiler.isArrayLiteralExpression(cases)) {
        throw new UnsupportedEvidenceError('Low-level table cases require static source ownership.', undefined);
    }
    if (cases.elements.some(analysis.compiler.isSpreadElement)) {
        throw new UnsupportedEvidenceError('Low-level table case spreads have ambiguous source ownership.', undefined);
    }
    const row = cases.elements[index];
    if (row === undefined) {
        throw new UnsupportedEvidenceError('Table case source index is missing.', undefined);
    }
    return await objectField(analysis, row, 'body');
}
const authoringNames = new Set([
    'test',
    'table',
    'createTestCase',
    'createTable',
    'withResource',
    'withResources',
    'withRuntime',
    'defineParameterizedTestBody'
]);
async function expressionName(analysis: SourceAnalysis, expression: Node): Promise<string | undefined> {
    const location = analysis.compiler.isPropertyAccessExpression(expression) ? expression.name : expression;
    const symbol = await sourceSymbol(analysis, location);
    return symbol?.name;
}
async function authoringName(
    analysis: SourceAnalysis,
    expression: Node,
    seen: ReadonlySet<Node>
): Promise<string | undefined> {
    const name = await expressionName(analysis, expression);
    if (name !== undefined && authoringNames.has(name)) {
        return name;
    }
    if (seen.has(expression)) {
        throw new UnsupportedEvidenceError('Cyclic authoring API alias.', undefined);
    }
    const next = await nextExpression(analysis, expression);
    return next === undefined ? name : await authoringName(analysis, next, new Set([ ...seen, expression ]));
}
async function callName(analysis: SourceAnalysis, call: CallExpression): Promise<string | undefined> {
    return await authoringName(analysis, call.expression, new Set());
}
async function positionalBody(
    analysis: SourceAnalysis,
    call: CallExpression,
    first: Node,
    name: string | undefined
): Promise<Node> {
    const positional = [ 'test', 'withResource', 'withResources', 'withRuntime' ];
    const body = call.arguments[1];
    const hasNameAndMatchesPositional = name !== undefined && positional.includes(name);
    if (hasNameAndMatchesPositional && body !== undefined) {
        return body;
    }
    return await objectField(analysis, first, name === 'table' ? 'test' : 'body');
}
async function bodyExpression(
    analysis: SourceAnalysis,
    call: CallExpression,
    origin: TestBodyOrigin
): Promise<Node> {
    const name = await callName(analysis, call);
    const first = call.arguments[0];
    if (first === undefined) {
        throw new UnsupportedEvidenceError('Callback construction has no arguments.', undefined);
    }
    if (name === 'defineParameterizedTestBody') {
        return first;
    }
    if (name === 'createTable' && isTableBodyOrigin(origin)) {
        return await tableCaseExpression(analysis, first, origin.tableIndex);
    }
    return await positionalBody(analysis, call, first, name);
}
function callAtOffset(
    analysis: SourceAnalysis,
    file: SourceFile,
    offset: number
): CallExpression {
    const calls: CallExpression[] = [];
    function visit(node: Node): void {
        if (node.getStart(file) <= offset && offset < node.end) {
            if (analysis.compiler.isCallExpression(node)) {
                calls.push(node);
            }
            node.forEachChild(visit);
        }
    }
    visit(file);
    const call = calls.at(-1);
    if (call === undefined) {
        throw new UnsupportedEvidenceError('Callback source location does not identify an authoring call.', undefined);
    }
    return call;
}
async function locatedCall(analysis: SourceAnalysis, origin: TestBodyOrigin): Promise<CallExpression> {
    const location = resolveSourceLocation(origin.location);
    if (location.kind !== 'known' || location.line === null || location.column === null) {
        throw new UnsupportedEvidenceError('Type-test checking requires a known callback source location.', undefined);
    }
    const file = await originalSourceFile(analysis, location.file);
    if (file === undefined) {
        throw new UnsupportedEvidenceError(
            `Callback source is outside the checker project: ${location.file}. Check ${analysis.projectConfigPath}.`,
            undefined
        );
    }
    const call = callAtOffset(
        analysis,
        file,
        file.getPositionOfLineAndCharacter(location.line - 1, location.column - 1)
    );
    return call;
}
function preferredOrigin(origin: TestBodyOrigin): TestBodyOrigin {
    if (!isTableBodyOrigin(origin) || origin.forwarded === null) {
        return origin;
    }
    return resolveSourceLocation(origin.forwarded.location).kind === 'known' ? origin.forwarded : origin;
}
export async function resolveBodyOrigin(analysis: SourceAnalysis, supplied: TestBodyOrigin): Promise<SourceBody> {
    const origin = preferredOrigin(supplied);
    const call = await locatedCall(analysis, origin);
    if (!await supportedCall(analysis, call)) {
        throw new UnsupportedEvidenceError('Callback anchor does not identify a supported authoring API.', undefined);
    }
    return await declaredBody(analysis, await bodyExpression(analysis, call, origin));
}
export function namedBodyParameter(analysis: SourceAnalysis, body: SourceBody): Identifier {
    const parameter = body.parameters[0];
    if (parameter === undefined || !analysis.compiler.isIdentifier(parameter.name)) {
        throw new UnsupportedEvidenceError('Checking requires a named first callback parameter.', undefined);
    }
    return parameter.name;
}

function inlineObject(analysis: SourceAnalysis, node: Node | undefined): ObjectLiteralExpression {
    const { compiler } = analysis;
    if (
        node === undefined || !compiler.isObjectLiteralExpression(node) ||
        node.properties.some(function dynamic(property) {
            return compiler.isSpreadAssignment(property) || compiler.isComputedPropertyName(property.name);
        })
    ) {
        throw new UnsupportedEvidenceError('Use an inline object without spreads or computed fields.', undefined);
    }
    return node;
}

function inlineField(
    analysis: SourceAnalysis,
    node: Node | undefined,
    field: string
): Expression {
    const { compiler } = analysis;
    const object = inlineObject(analysis, node);
    const property = object.properties.findLast(function named(entry) {
        return compiler.isPropertyAssignment(entry) &&
            (compiler.isIdentifier(entry.name) || compiler.isStringLiteral(entry.name)) &&
            entry.name.text === field;
    });
    if (property === undefined || !compiler.isPropertyAssignment(property)) {
        throw new UnsupportedEvidenceError(`Expected an inline type-table ${field} field.`, undefined);
    }
    return property.initializer;
}

function inlineList(
    analysis: SourceAnalysis,
    node: Expression,
    field: string
): readonly Expression[] {
    const { compiler } = analysis;
    if (
        !compiler.isArrayLiteralExpression(node) || node.elements.length === 0 ||
        node.elements.some(compiler.isSpreadElement)
    ) {
        throw new UnsupportedEvidenceError(`Use a nonempty inline list of type-table ${field}.`, undefined);
    }
    return node.elements;
}

function hasEarlyReturn(compiler: CompilerSyntax, node: Node): boolean {
    if (compiler.isFunctionLike(node)) {
        return false;
    }
    return compiler.isReturnStatement(node) || node.forEachChild(function returnsEarly(child) {
        return hasEarlyReturn(compiler, child) || undefined;
    }) === true;
}

function assertionsCallback(analysis: SourceAnalysis, source: Expression | undefined): SourceBody {
    const { compiler } = analysis;
    const field = inlineObject(analysis, source).properties.findLast(function assertions(property) {
        return (compiler.isPropertyAssignment(property) || compiler.isMethodDeclaration(property)) &&
            (compiler.isIdentifier(property.name) || compiler.isStringLiteral(property.name)) &&
            property.name.text === 'assertions';
    });
    const callback = field !== undefined && compiler.isPropertyAssignment(field) ? field.initializer : field;
    if (
        callback === undefined ||
        !isSourceBody(compiler, callback)
    ) {
        throw new UnsupportedEvidenceError('Use an inline type-table assertions callback.', undefined);
    }
    return callback;
}

function finalAssertionList(compiler: CompilerSyntax, body: Block): Expression {
    const last = body.statements.at(-1);
    if (
        last === undefined || !compiler.isReturnStatement(last) || last.expression === undefined ||
        body.statements.slice(0, -1).some(function returnsEarly(statement) {
            return hasEarlyReturn(compiler, statement);
        })
    ) {
        throw new UnsupportedEvidenceError(
            'Return one inline list of type-table assertions at the end of the body.',
            undefined
        );
    }
    return last.expression;
}

function returnedAssertions(analysis: SourceAnalysis, callback: SourceBody): readonly Expression[] {
    const { compiler } = analysis;
    const { body } = callback;
    if (body === undefined || callback.parameters.length > 0) {
        throw new UnsupportedEvidenceError('Use a parameterless type-table assertions callback.', undefined);
    }
    const array = compiler.isBlock(body) ? finalAssertionList(compiler, body) : body;
    return inlineList(analysis, array, 'assertions');
}

type PlannedRow = { readonly index: number; readonly title: string; };
type TypeTableRow = { readonly callback: SourceBody; readonly assertions: readonly Expression[]; };

function rowAssertions(
    analysis: SourceAnalysis,
    cases: readonly Expression[],
    row: PlannedRow
): TypeTableRow {
    const source = cases[row.index];
    const title = inlineField(analysis, source, 'title');
    if (!analysis.compiler.isStringLiteralLike(title) || title.text !== row.title) {
        throw new UnsupportedEvidenceError('Use a literal type-table case title matching the planned case.', undefined);
    }
    const callback = assertionsCallback(analysis, source);
    return { callback, assertions: returnedAssertions(analysis, callback) };
}

export async function resolveTypeTableRow(
    analysis: SourceAnalysis,
    origin: TestBodyOrigin,
    title: string
): Promise<TypeTableRow | null> {
    if (!isTableBodyOrigin(origin) || !ownsTypeTableBody(origin.body)) {
        return null;
    }
    const call = await locatedCall(analysis, preferredOrigin(origin));
    if (await typesMember(analysis, call.expression) !== 'table') {
        throw new UnsupportedEvidenceError('Cannot locate the authored types.table call.', undefined);
    }
    const cases = inlineList(analysis, inlineField(analysis, call.arguments[0], 'cases'), 'cases');
    return rowAssertions(analysis, cases, { index: origin.tableIndex, title });
}
