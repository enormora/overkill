import { basename, relative, sep } from 'node:path';
import ts from 'typescript';

import { workerRuntimeModuleContexts } from './source/run/worker-runtime-module-contexts.ts';

const contexts = new Map(workerRuntimeModuleContexts.map(function sourceContext(context) {
    return [ context.source, context.name ];
}));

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

function dynamicImportEdit(node, file, commonJs) {
    if (!ts.isCallExpression(node) || node.expression.kind !== ts.SyntaxKind.ImportKeyword) {
        return null;
    }
    const [ request ] = node.arguments;
    if (request === undefined || ts.isStringLiteralLike(request)) {
        return null;
    }
    if (commonJs) {
        return [
            node.expression.getStart(file),
            node.expression.end,
            '__overkillLoadNativeModule'
        ];
    }
    const start = request.getStart(file);
    return [ start, start, '/* webpackIgnore: true */ ' ];
}

function isImportMetaUrl(node) {
    return ts.isPropertyAccessExpression(node) && isImportMeta(node.expression) && node.name.text === 'url';
}

function importMetaReplacement(node, configuration) {
    const { context, url, relativePath } = configuration;
    if (context === undefined && isImportMetaUrl(node)) {
        return url;
    }
    if (!isImportMeta(node)) {
        return null;
    }
    if (context === undefined) {
        throw new Error(`The worker bundle needs a module context for ${relativePath}.`);
    }
    return '__overkillWorkerModuleContext';
}

function applySourceEdits(source, edits) {
    const ordered = edits.toSorted(function rightToLeft(left, right) {
        return right[0] - left[0];
    });
    let text = source;
    for (const [ first, last, value ] of ordered) {
        text = text.slice(0, first) + value + text.slice(last);
    }
    return text;
}

function rewriteModuleSource(file, configuration) {
    const edits = [];
    let needsNativeImport = false;
    let needsFileUrl = false;
    function visit(node) {
        const imported = dynamicImportEdit(node, file, configuration.commonJs);
        if (imported !== null) {
            edits.push(imported);
            needsNativeImport = needsNativeImport || configuration.commonJs;
        }
        const replacement = importMetaReplacement(node, configuration);
        if (replacement !== null) {
            edits.push([ node.getStart(file), node.end, replacement ]);
            needsFileUrl = needsFileUrl || configuration.commonJs && replacement === configuration.url;
            return;
        }
        ts.forEachChild(node, visit);
    }
    visit(file);
    const fileUrl = needsFileUrl ? 'import { pathToFileURL as __overkillRuntimeFileUrl } from "node:url";\n' : '';
    const nativeImport = needsNativeImport
        ? 'import { loadNativeModule as __overkillLoadNativeModule } from "./native-import.cjs";\n'
        : '';
    return `${fileUrl}${nativeImport}${applySourceEdits(file.text, edits)}`;
}

function moduleConfiguration(modulePath, options) {
    const { sourceRoot, runtimePath, commonJs } = options;
    const relativePath = relative(sourceRoot, modulePath).split(sep).join('/');
    const pathFromRuntime = JSON.stringify(relativeImport(runtimePath, modulePath));
    const base = commonJs ? '__overkillRuntimeFileUrl(__filename)' : 'import.meta.url';
    const url = `new URL(${pathFromRuntime}, ${base}).href`;
    const context = contexts.get(relativePath);
    return { relativePath, url, context, commonJs };
}

export function rewriteWorkerModule(source, modulePath, options, emitContext) {
    const configuration = moduleConfiguration(modulePath, options);
    const output = /\bimport\s*[(./]/u.test(source)
        ? rewriteModuleSource(ts.createSourceFile(modulePath, source, ts.ScriptTarget.Latest, true), configuration)
        : source;
    const { context, relativePath } = configuration;
    if (context === undefined) {
        return output;
    }
    emitContext(context, contextSource(relativePath));
    const contextSpecifier = JSON.stringify(`./${context}`);
    return `import { context as __overkillWorkerModuleContext } from ${contextSpecifier};\n${output}`;
}
