import { SyntaxKind } from '@typescript/native/ast';

const compilerKindNames: Readonly<Record<string, readonly string[]>> = {
    AccessorProperty: [ 'PropertyDeclaration' ],
    TSAbstractAccessorProperty: [ 'PropertyDeclaration' ],
    TSAbstractMethodDefinition: [ 'GetAccessor', 'MethodDeclaration', 'SetAccessor' ],
    ArrowFunctionExpression: [ 'ArrowFunction' ],
    ArrayExpression: [ 'ArrayLiteralExpression' ],
    ArrayPattern: [ 'ArrayBindingPattern', 'ArrayLiteralExpression' ],
    AssignmentExpression: [ 'BinaryExpression' ],
    AssignmentPattern: [ 'BindingElement', 'BinaryExpression', 'Parameter', 'ShorthandPropertyAssignment' ],
    BinaryExpression: [ 'BinaryExpression' ],
    BlockStatement: [ 'Block', 'ModuleBlock' ],
    CatchClause: [ 'CatchClause' ],
    ChainExpression: [ 'CallExpression', 'ElementAccessExpression', 'NonNullExpression', 'PropertyAccessExpression' ],
    ClassBody: [ 'ClassDeclaration', 'ClassExpression' ],
    ExportAllDeclaration: [ 'ExportDeclaration' ],
    ExportDefaultDeclaration: [ 'ClassDeclaration', 'ExportAssignment', 'FunctionDeclaration', 'InterfaceDeclaration' ],
    ExportNamedDeclaration: [
        'ClassDeclaration',
        'EnumDeclaration',
        'ExportDeclaration',
        'FunctionDeclaration',
        'ImportEqualsDeclaration',
        'InterfaceDeclaration',
        'ModuleDeclaration',
        'TypeAliasDeclaration',
        'VariableStatement'
    ],
    FunctionExpression: [
        'ArrowFunction',
        'Constructor',
        'FunctionExpression',
        'GetAccessor',
        'MethodDeclaration',
        'SetAccessor'
    ],
    ImportAttribute: [ 'ImportAttribute' ],
    ImportDefaultSpecifier: [ 'ImportClause' ],
    ImportExpression: [ 'CallExpression' ],
    ImportNamespaceSpecifier: [ 'NamespaceImport' ],
    JSXElement: [ 'JsxElement', 'JsxSelfClosingElement' ],
    JSXOpeningElement: [ 'JsxOpeningElement', 'JsxSelfClosingElement' ],
    JSXClosingElement: [ 'JsxClosingElement' ],
    JSXIdentifier: [ 'Identifier', 'ThisKeyword' ],
    JSXExpressionContainer: [ 'JsxExpression' ],
    JSXFragment: [ 'JsxFragment' ],
    JSXOpeningFragment: [ 'JsxOpeningFragment' ],
    JSXClosingFragment: [ 'JsxClosingFragment' ],
    Literal: [
        'BigIntLiteral',
        'FalseKeyword',
        'NullKeyword',
        'NumericLiteral',
        'RegularExpressionLiteral',
        'StringLiteral',
        'TrueKeyword'
    ],
    LogicalExpression: [ 'BinaryExpression' ],
    MemberExpression: [ 'ElementAccessExpression', 'PropertyAccessExpression', 'QualifiedName' ],
    MethodDefinition: [ 'Constructor', 'GetAccessor', 'MethodDeclaration', 'SetAccessor' ],
    ObjectExpression: [ 'ObjectLiteralExpression' ],
    ObjectPattern: [ 'ObjectBindingPattern', 'ObjectLiteralExpression' ],
    Program: [ 'SourceFile' ],
    Property: [
        'BindingElement',
        'GetAccessor',
        'MethodDeclaration',
        'PropertyAssignment',
        'SetAccessor',
        'ShorthandPropertyAssignment'
    ],
    PropertyDefinition: [ 'PropertyDeclaration' ],
    RestElement: [ 'BindingElement', 'Parameter', 'SpreadAssignment', 'SpreadElement' ],
    SequenceExpression: [ 'BinaryExpression', 'CommaListExpression' ],
    SpreadElement: [ 'SpreadAssignment', 'SpreadElement' ],
    StaticBlock: [ 'ClassStaticBlockDeclaration' ],
    Super: [ 'SuperKeyword' ],
    SwitchCase: [ 'CaseClause', 'DefaultClause' ],
    TemplateElement: [ 'NoSubstitutionTemplateLiteral', 'TemplateHead', 'TemplateMiddle', 'TemplateTail' ],
    TemplateLiteral: [ 'NoSubstitutionTemplateLiteral', 'TemplateExpression' ],
    ThisExpression: [ 'ThisKeyword', 'Identifier' ],
    TSAbstractPropertyDefinition: [ 'PropertyDeclaration' ],
    TSCallSignatureDeclaration: [ 'CallSignature' ],
    TSClassImplements: [ 'ExpressionWithTypeArguments', 'TypeReference' ],
    TSConstructSignatureDeclaration: [ 'ConstructSignature' ],
    TSDeclareFunction: [ 'FunctionDeclaration' ],
    TSEmptyBodyFunctionExpression: [ 'Constructor', 'FunctionDeclaration', 'MethodDeclaration' ],
    TSInstantiationExpression: [ 'ExpressionWithTypeArguments' ],
    TSInterfaceHeritage: [ 'ExpressionWithTypeArguments', 'TypeReference' ],
    TSMethodSignature: [ 'MethodSignature', 'GetAccessor', 'SetAccessor' ],
    TSTypeAssertion: [ 'TypeAssertionExpression' ],
    TSTypeQuery: [ 'TypeQuery', 'ImportType' ],
    TSModuleBlock: [ 'ModuleBlock' ],
    TSParameterProperty: [ 'Parameter' ],
    TSQualifiedName: [ 'QualifiedName' ],
    TSRestType: [ 'NamedTupleMember', 'RestType' ],
    UnaryExpression: [ 'DeleteExpression', 'PrefixUnaryExpression', 'TypeOfExpression', 'VoidExpression' ],
    UpdateExpression: [ 'PostfixUnaryExpression', 'PrefixUnaryExpression' ],
    VariableDeclaration: [ 'VariableDeclarationList', 'VariableStatement' ],
    VariableDeclarator: [ 'VariableDeclaration' ]
};

const compilerKinds = new Map<string, SyntaxKind>();
for (const [ name, kind ] of Object.entries(SyntaxKind)) {
    if (typeof kind === 'number') {
        compilerKinds.set(name, kind);
    }
}

export function readCompilerKinds(type: string): ReadonlySet<SyntaxKind> {
    const names = compilerKindNames[type] ?? [ type.replace(/^TS/u, '').replace(/^JSX/u, 'Jsx') ];
    return new Set(names.flatMap(function findKind(name) {
        const kind = compilerKinds.get(name);
        return kind === undefined ? [] : [ kind ];
    }));
}
