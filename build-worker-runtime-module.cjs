const { basename, relative, sep } = require('node:path');
const ts = require('typescript');

const contexts = new Map([
    [ 'module-loading-scope.js', 'engine-context.mjs' ],
    [ 'run/run-record-versions.js', 'run-context.mjs' ],
    [ 'resources/simulated-http-witness.js', 'resources-context.mjs' ]
]);

function isImportMeta(node) {
    return ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword;
}

function relativeImport(from, to) {
    const path = relative(from, to).split(sep).join('/');
    return path.startsWith('.') ? path : `./${path}`;
}

function contextSource(file) {
    const filename = JSON.stringify(`./${basename(file)}`);
    return `import { fileURLToPath } from 'node:url';
const url = new URL(${filename}, import.meta.url).href;
export const context = { ...import.meta, url, filename: fileURLToPath(url), main: false };
`;
}

module.exports = function compileWorkerModule(source) {
    const { sourceRoot, runtimePath } = this.getOptions();
    const relativePath = relative(sourceRoot, this.resourcePath).split(sep).join('/');
    const file = ts.createSourceFile(this.resourcePath, source, ts.ScriptTarget.Latest, true);
    const context = contexts.get(relativePath);
    const url = `new URL(${JSON.stringify(relativeImport(runtimePath, this.resourcePath))}, import.meta.url).href`;
    const edits = [];
    let includesContext = false;

    function visit(node) {
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            const [ request ] = node.arguments;
            if (request !== undefined && !ts.isStringLiteralLike(request)) {
                edits.push([ request.getStart(file), request.getStart(file), '/* rspackIgnore: true */ ' ]);
            }
        }
        if (context === undefined && ts.isPropertyAccessExpression(node) &&
            isImportMeta(node.expression) && node.name.text === 'url') {
            edits.push([ node.getStart(file), node.end, url ]);
            return;
        }
        if (isImportMeta(node)) {
            if (context === undefined) {
                throw new Error(`The worker bundle needs a module context for ${relativePath}.`);
            }
            includesContext = true;
            edits.push([ node.getStart(file), node.end, '__overkillWorkerModuleContext' ]);
            return;
        }
        ts.forEachChild(node, visit);
    }

    visit(file);
    let output = source;
    for (const [ first, last, value ] of edits.toSorted(([ left ], [ right ]) => right - left)) {
        output = output.slice(0, first) + value + output.slice(last);
    }
    if (!includesContext) {
        return output;
    }
    this.emitFile(context, contextSource(relativePath));
    return `import { context as __overkillWorkerModuleContext } from ${JSON.stringify(`./${context}`)};\n${output}`;
};
