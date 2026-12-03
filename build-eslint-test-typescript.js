import { mkdir, copyFile, readFile, readdir, appendFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import typescript from 'typescript';

const require = createRequire(import.meta.url);
const parser = require.resolve('@typescript-eslint/parser');
const parserRequire = createRequire(parser);
const estree = dirname(parserRequire.resolve('@typescript-eslint/typescript-estree'));
const nativeEntry = join(estree, 'native/index.js');
const nativeProjectBinding = resolve('build-eslint-test-typescript-project-binding.js');
const compatibilityModule = resolve('build-eslint-test-typescript-estree-compatibility.js');
const output = 'target/eslint-test-typescript/parser.cjs';

const enumNames = [
    'CheckFlags',
    'DiagnosticCategory',
    'Extension',
    'IndexKind',
    'JsxEmit',
    'LanguageVariant',
    'ModifierFlags',
    'ModuleKind',
    'NodeFlags',
    'ObjectFlags',
    'ScriptKind',
    'ScriptTarget',
    'SymbolFlags',
    'SyntaxKind',
    'TypeFlags'
];
const metadata = {
    ...Object.fromEntries(enumNames.map(function readEnum(name) {
        return [ name, typescript[name] ];
    })),
    version: typescript.version,
    versionMajorMinor: typescript.versionMajorMinor
};
const replacements = new Map([
    [
        'typescript',
        `module.exports = require(${JSON.stringify(compatibilityModule)})
        .createTypeScriptEstreeCompatibility(${JSON.stringify(metadata)});`
    ],
    [ 'typescript/lib/tsserverlibrary', 'module.exports = {};' ],
    [
        'debug',
        `
        function quiet() {}
        function createQuietLogger() { return quiet; }
        createQuietLogger.enabled = () => false;
        createQuietLogger.enable = quiet;
        module.exports = createQuietLogger;
    `
    ]
]);

function compileParserBundle() {
    return build({
        stdin: {
            contents: [
                `require(${JSON.stringify(nativeEntry)});`,
                `exports.parseForESLint = require(${JSON.stringify(parser)}).parseForESLint;`,
                `exports.parseInTypeScriptProject = require(${
                    JSON.stringify(nativeProjectBinding)
                }).parseInTypeScriptProject;`
            ]
                .join('\n'),
            resolveDir: process.cwd(),
            sourcefile: 'eslint-test-typescript-bundle.cjs'
        },
        outfile: output,
        platform: 'node',
        format: 'cjs',
        bundle: true,
        metafile: true,
        external: [ '@typescript/native/*' ],
        plugins: [ {
            name: 'typescript-estree-compiler',
            setup(builder) {
                builder.onResolve({
                    filter: /^(?:debug|typescript(?:\/lib\/tsserverlibrary)?|\.\/createNativeProjectService)$/
                }, function ({ path, importer }) {
                    if (replacements.has(path)) {
                        return { path, namespace: 'overkill' };
                    }
                    return dirname(importer) === dirname(nativeEntry) ? { path: nativeProjectBinding } : undefined;
                });
                builder.onLoad({ filter: /.*/, namespace: 'overkill' }, function ({ path }) {
                    return { contents: replacements.get(path), resolveDir: process.cwd(), loader: 'js' };
                });
            }
        } ]
    });
}

const result = await compileParserBundle();
const inputs = Object.keys(result.metafile.inputs);
if (
    inputs.some(function importsClassicCompiler(file) {
        return /(?:^|\/)node_modules\/typescript\/lib\//u.test(file);
    }) ||
    inputs.every(function importsProjectBinding(file) {
        return resolve(file) !== nativeProjectBinding;
    })
) {
    throw new Error('The parser must use the managed project service and exclude the classic compiler.');
}

function findBundledPackage(file) {
    const marker = `${sep}node_modules${sep}`;
    const absolute = resolve(file);
    const index = absolute.lastIndexOf(marker);
    if (index === -1) {
        return [];
    }
    const start = index + marker.length;
    const [ scopeOrName, scopedName ] = absolute.slice(start).split(sep);
    const name = scopeOrName.startsWith('@') ? join(scopeOrName, scopedName) : scopeOrName;
    return [ absolute.slice(0, start) + name ];
}

function comparePaths(left, right) {
    return left.localeCompare(right);
}

async function readNotices(folder) {
    const manifest = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
    const files = await readdir(folder);
    const noticeFiles = files
        .filter(function isNotice(file) {
            return /^(?:LICENSE|NOTICE)(?:[.-].*)?$/iu.test(file);
        })
        .toSorted(comparePaths);
    return await Promise.all(noticeFiles.map(async function readNotice(file) {
        const notice = await readFile(join(folder, file), 'utf8');
        return `${manifest.name}/${file}\n${notice}`;
    }));
}

const bundledPackages = Array.from(new Set(inputs.flatMap(findBundledPackage))).toSorted(comparePaths);
const notices = await Promise.all(
    [ ...bundledPackages, dirname(require.resolve('typescript/package.json')) ].map(readNotices)
);
await appendFile(output, `\n/*\n${notices.flat().join('\n\n').replaceAll('*/', '* /')}\n*/\n`);
for (const base of [ 'target/build', 'target/package-build' ]) {
    const destination = join(base, 'source/eslint-test/assets/typescript-parser.cjs');
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(output, destination);
}
