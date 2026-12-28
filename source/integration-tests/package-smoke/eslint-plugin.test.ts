import { execFile } from 'node:child_process';
import { consumerEnvironment } from './support/consumer-environment.ts';
import { packageConsumer } from './support/package-consumer.ts';

const script = String.raw`
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { overkillPlugin as plugin } from '@overkill-dev/eslint-plugin';

const { Linter } = await import(${JSON.stringify(import.meta.resolve('eslint'))});
const { default: ts } = await import(${JSON.stringify(import.meta.resolve('typescript'))});
const parser = await import(${JSON.stringify(import.meta.resolve('@typescript-eslint/parser'))});

const code = [
    "import { test, wrap, composite, wrapComposite } from './barrel.js';",
    "test('forward', scope => { consume(scope.assert); return scope.assert.collect(); });",
    "test('clean', scope => { consume('data'); return scope.assert.collect(); });",
    "declare function consume(value: unknown): void;",
    "wrap(scope => { consume(scope); return scope.assert.collect(); });",
    "const isOk = composite({ name: 'ok', assert: (check, status: number) => check.equal(status, 200) });",
    "test('composite', scope => { scope.assert(isOk, 200); return scope.assert.collect(); });",
    "const wrapped = wrapComposite({ name: 'wrapped', assert: (check, status: number) => check.equal(status, 200) });",
    "test('wrapped composite', scope => { scope.assert(wrapped, 200); return scope.assert.collect(); });",
    "test('self comparison', scope => {",
    "    const value = 1; scope.assert.equal(value, value); return scope.assert.collect(); });",
    "test('reversed operands', scope => { scope.assert.equal(200, Number('200')); return scope.assert.collect(); });",
    "test('semantic check', scope => {",
    "    const status = 'ready'; scope.assert.true(typeof status === 'string'); return scope.assert.collect(); });",
    "const shared = { count: 0 };",
    "test('shared mutation', scope => { const alias = shared; alias.count++; return scope.assert.collect(); });",
    "test('separate setup', scope => { scope.assert.throws(() => { Number('1'); JSON.parse('{'); },",
    "    { message: /JSON/ }); return scope.assert.collect(); });",
    "declare function load(): number;",
    "test('duplicate', ({ assert }) => { const value = load();",
    "    assert.equal(value, 3); assert.equal(value, 3); return assert.collect(); });"
].join('\n');
const leak = '{ consume(scope.assert); return scope.assert.collect(); }';
const caseBody = 'scope => ' + leak;
const trialBody = '(input, scope) => ' + leak;
const modelStep = '(state, system, scope) => { consume(scope.assert); }';
const layerSetup = [
    "import * as authoring from './barrel.js';",
    "import { facade, related, benchTest } from './barrel.js';",
    "import { createTestFacade } from '@overkill-dev/test';",
    "import { table as benchTable } from '@overkill-dev/test/bench';",
    "import { defineResource } from '@overkill-dev/test/resources';",
    "import { differential } from '@overkill-dev/differential';",
    "import { linearizability } from '@overkill-dev/linearizability';",
    "import { model, modelScenario } from '@overkill-dev/model';",
    "import { gen } from '@overkill-dev/property';",
    "declare function consume(value: unknown): void;",
    "declare const unrelated: typeof facade.test;",
    "const mapped = createTestFacade({ mapScope: () => ({ account: 'one' }) });",
    "const cache = defineResource({ name: 'cache', scope: 'per-case', requirements: [],",
    "    acquire: () => new Map<string, string>(), dispose: null });",
    "const connected = createTestFacade({ resources: { cache } });",
    "const rows = { title: 'rows', cases: [1, 2], caseTitle: String };",
    "const identity = (value: number) => value;",
    "const implementations = [{ name: 'a', run: identity }, { name: 'b', run: identity }] as const;",
    "const expected = { initial: () => 0, transition: (state: number) => ({ kind: 'enabled' as const, state }) };",
    "const scenario = { ...expected, commands: () => gen.integer({ min: 1, max: 2 }),",
    "    length: { minLength: 1, maxLength: 2 }, codec: null, examples: [], coverage: [],",
    "    create: () => 0, run: () => undefined, check: () => undefined };"
];
const escapingLayers = [
    "facade.test({ title: 'object', body: " + caseBody + " });",
    "facade.table({ ...rows, test: " + caseBody + " });",
    "facade.defineParameterizedTestBody<number>(" + caseBody + ");",
    "authoring.facade.test('namespace', " + caseBody + ");",
    "mapped.test('mapped scope', " + caseBody + ");",
    "connected.test('resources', " + caseBody + ");",
    "benchTest('benchmark', " + caseBody + ");",
    "benchTable({ ...rows, test: " + caseBody + " });",
    "related({ transform: identity, run: " + trialBody + ", check: (_, sample) => sample.assert.collect() });",
    "related({ transform: identity, run: identity, check: " + trialBody + " });",
    "differential({ implementations, check: " + trialBody + " });",
    "model({ ...scenario, title: 'creation', settings: {}, create: " + caseBody + " });",
    "modelScenario({ ...scenario, run: " + modelStep + " });",
    "modelScenario({ ...scenario, check: " + modelStep + " });",
    "linearizability({ create: " + caseBody + ", run: identity, model: expected, maxWork: 10 });"
];
const quietLayers = [
    "let rebound = facade.test;",
    "rebound = unrelated;",
    "rebound('rebound', " + caseBody + ");",
    "facade.test('data', scope => { consume('data'); return scope.assert.collect(); });"
];
const layers = [...layerSetup, ...escapingLayers, ...quietLayers].join('\n');
writeFileSync('package.json', JSON.stringify({ type: 'module' }));
writeFileSync('facade.d.ts', [
    "import { createTestFacade, type TestBody } from '@overkill-dev/test';",
    "export declare const facade: ReturnType<typeof createTestFacade>;",
    "export declare const test: ReturnType<typeof createTestFacade>['test'];",
    "export declare function wrap(body: TestBody): ReturnType<typeof test>;"
].join('\n'));
writeFileSync('barrel.ts', [
    "export { facade, test, wrap } from './facade.js';",
    "export { test as benchTest } from '@overkill-dev/bench';",
    "export { relation as related } from '@overkill-dev/property';",
    "export { defineCompositeAssertion as composite } from '@overkill-dev/assert';",
    "import { defineCompositeAssertion } from '@overkill-dev/assert';",
    "export const wrapComposite: typeof defineCompositeAssertion = definition => defineCompositeAssertion(definition);"
].join('\n'));
writeFileSync('consumer.ts', code);
writeFileSync('layers.ts', layers);
writeFileSync('config.ts', [
    "import { overkillPlugin } from '@overkill-dev/eslint-plugin';",
    "export const rule = overkillPlugin.rules['no-scope-escape'];",
    "export const compositeRule = overkillPlugin.rules['no-single-use-trivial-assertion'];",
    "export const conditionalRule = overkillPlugin.rules['no-conditional-assertions'];",
    "export const selfComparisonRule = overkillPlugin.rules['no-self-comparison'];",
    "export const constantActualRule = overkillPlugin.rules['no-constant-actual-assert'];",
    "export const semanticRule = overkillPlugin.rules['prefer-semantic-assertions'];",
    "export const tableRule = overkillPlugin.rules['prefer-table'];",
    "export const duplicateRule = overkillPlugin.rules['no-duplicate-assertions'];",
    "export const setupRule = overkillPlugin.rules['no-setup-in-error-assertion'];",
    "export const sharedStateRule = overkillPlugin.rules['no-shared-mutable-test-state'];",
    "export const directExecutionRule = overkillPlugin.rules['consistent-run-if-main'];",
    "export const reexportRule = overkillPlugin.rules['no-reexported-test-node'];"
].join('\n'));
const compiler = {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ESNext,
    strict: true,
    skipLibCheck: true,
    types: []
};
const filename = resolve('consumer.ts');
const layersFilename = resolve('layers.ts');
const program = ts.createProgram([filename, layersFilename, resolve('config.ts')], compiler);
const errors = ts.getPreEmitDiagnostics(program);
if (errors.length !== 0) throw new Error(JSON.stringify(errors.map(error => error.messageText)));
const linter = new Linter();
const rule = 'overkill/no-scope-escape';
const compositeRule = 'overkill/no-single-use-trivial-assertion';
const selfComparisonRule = 'overkill/no-self-comparison';
const constantActualRule = 'overkill/no-constant-actual-assert';
const semanticRule = 'overkill/prefer-semantic-assertions';
const setupRule = 'overkill/no-setup-in-error-assertion';
const duplicateRule = 'overkill/no-duplicate-assertions';
const sharedStateRule = 'overkill/no-shared-mutable-test-state';
const settings = {
    plugins: { overkill: plugin },
    rules: {
        [rule]: 'error',
        [compositeRule]: 'error',
        [selfComparisonRule]: 'error',
        [constantActualRule]: 'error',
        [semanticRule]: 'error',
        [setupRule]: 'error',
        [duplicateRule]: 'error',
        [sharedStateRule]: 'error'
    }
};
const syntaxDiagnostics = linter.verify(
    "import { test } from '@overkill-dev/test'; test('escape', scope => scope.assert);",
    [settings]
);
if (syntaxDiagnostics.length !== 1 || syntaxDiagnostics[0].ruleId !== rule) {
    throw new Error(JSON.stringify(syntaxDiagnostics));
}
const syntaxDuplicate = linter.verify(
    "import { test } from '@overkill-dev/test'; " +
        "test('duplicate', ({ assert }) => { assert.true(true); assert.true(true); });",
    [settings]
);
if (syntaxDuplicate.length !== 1 || syntaxDuplicate[0].ruleId !== duplicateRule) {
    throw new Error(JSON.stringify(syntaxDuplicate));
}
const syntaxTable = linter.verify([
    "import { suite, test } from '@overkill-dev/test';",
    "suite('numbers', [",
    "    test('one', scope => { scope.assert.equal(1 + 1, 2); return scope.assert.collect(); }),",
    "    test('two', scope => { scope.assert.equal(2 + 1, 3); return scope.assert.collect(); })",
    "]);"
].join('\n'), [{
    plugins: { overkill: plugin },
    rules: { 'overkill/prefer-table': 'error' }
}]);
if (syntaxTable.length !== 1 || syntaxTable[0].ruleId !== 'overkill/prefer-table' ||
    syntaxTable[0].messageId !== 'preferTable' || syntaxTable[0].line !== 3) {
    throw new Error(JSON.stringify(syntaxTable));
}
const syntaxConditional = linter.verify([
    "import { test } from '@overkill-dev/test';",
    "test('conditional', scope => {",
    "    if (globalThis.ready) scope.assert.true(true);",
    "    return scope.assert.collect();",
    "});"
].join('\n'), [{
    plugins: { overkill: plugin },
    rules: { 'overkill/no-conditional-assertions': 'error' }
}]);
if (syntaxConditional.length !== 1 || syntaxConditional[0].ruleId !== 'overkill/no-conditional-assertions' ||
    syntaxConditional[0].messageId !== 'conditionalAssertion' || syntaxConditional[0].line !== 3) {
    throw new Error(JSON.stringify(syntaxConditional));
}
const syntaxComposite = linter.verify([
    "import * as assert from '@overkill-dev/assert';",
    "import { test } from '@overkill-dev/test';",
    "const isOk = assert.defineCompositeAssertion({ name: 'ok',",
    "    assert: (check, status) => check.equal(status, 200) });",
    "test('composite', scope => scope.assert(isOk, 200));"
].join('\n'), [settings]);
if (syntaxComposite.length !== 1 || syntaxComposite[0].ruleId !== compositeRule || syntaxComposite[0].line !== 3) {
    throw new Error(JSON.stringify(syntaxComposite));
}
const typedSettings = {
    files: ['**/*.ts'],
    languageOptions: { parser, parserOptions: { programs: [program] } }
};
const diagnostics = linter.verify(code, [{ ...settings, ...typedSettings }], { filename });
if (diagnostics.length !== 8 || diagnostics[0].ruleId !== rule || diagnostics[0].line !== 2 ||
    diagnostics[1].ruleId !== compositeRule || diagnostics[1].line !== 6 ||
    diagnostics[2].ruleId !== selfComparisonRule || diagnostics[2].line !== 11 ||
    diagnostics[3].ruleId !== constantActualRule || diagnostics[3].messageId !== 'constantActual' ||
    diagnostics[3].line !== 12 || diagnostics[4].ruleId !== semanticRule ||
    diagnostics[4].messageId !== 'preferSemanticAssertion' || diagnostics[4].line !== 14 ||
    diagnostics[5].ruleId !== sharedStateRule || diagnostics[5].messageId !== 'sharedMutation' ||
    diagnostics[5].line !== 16 || diagnostics[6].ruleId !== setupRule ||
    diagnostics[6].messageId !== 'separateSetup' || diagnostics[6].line !== 17 ||
    diagnostics[7].ruleId !== duplicateRule || diagnostics[7].messageId !== 'duplicateAssertion' ||
    diagnostics[7].line !== 21) {
    throw new Error(JSON.stringify(diagnostics));
}
const layerDiagnostics = linter.verify(layers, [{
    ...typedSettings,
    plugins: { overkill: plugin },
    rules: { [rule]: 'error' }
}], { filename: layersFilename });
const escapeLines = escapingLayers.map((_, index) => layerSetup.length + index + 1);
if (JSON.stringify(layerDiagnostics.map(({ line }) => line)) !== JSON.stringify(escapeLines)) {
    throw new Error(JSON.stringify(layerDiagnostics));
}
const reexportRule = 'overkill/no-reexported-test-node';
const entrySettings = [{
    files: ['entries/**/*.test.js'],
    plugins: { overkill: plugin },
    rules: { [reexportRule]: 'error' }
}];
const forwarding = "export { testNode } from './catalog.js';";
const entryDiagnostics = linter.verify(forwarding, entrySettings, { filename: 'entries/accounts.test.js' });
const supportDiagnostics = linter.verify(forwarding, entrySettings, { filename: 'support/catalog.js' });
if (entryDiagnostics.length !== 1 || entryDiagnostics[0].ruleId !== reexportRule ||
    entryDiagnostics[0].messageId !== 'forwardedRoot' || supportDiagnostics.length !== 0) {
    throw new Error(JSON.stringify({ entryDiagnostics, supportDiagnostics }));
}
const directExecutionRule = 'overkill/consistent-run-if-main';
const directExecutionSettings = [{
    files: ['entries/**/*.test.js'],
    ignores: ['entries/support/**'],
    plugins: { overkill: plugin },
    rules: { [directExecutionRule]: ['error', 'always'] }
}];
const missingBootstrap = linter.verify('', directExecutionSettings, { filename: 'entries/accounts.test.js' });
const ignoredBootstrap = linter.verify('', directExecutionSettings, { filename: 'entries/support/accounts.test.js' });
if (missingBootstrap.length !== 1 || missingBootstrap[0].ruleId !== directExecutionRule ||
    missingBootstrap[0].messageId !== 'missingRunIfMain' || ignoredBootstrap.length !== 0) {
    throw new Error(JSON.stringify({ missingBootstrap, ignoredBootstrap }));
}
for (const options of [[], ['sometimes'], ['always', 'never']]) {
    try {
        linter.verify('', [{
            plugins: { overkill: plugin },
            rules: { [directExecutionRule]: ['error', ...options] }
        }]);
    } catch (error) {
        if (error.message.includes(directExecutionRule)) continue;
        throw error;
    }
    throw new Error('Invalid direct execution options accepted: ' + JSON.stringify(options));
}
console.log('Packed ESLint plugin passed');
`;

const { test } = packageConsumer('loads and types the packed ESLint plugin', function (consumerDirectory) {
    return { consumerDirectory };
});

export const testNode = test('loads and types the packed ESLint plugin', async function (scope) {
    const { consumerDirectory } = scope.resources.consumer;
    const output = await new Promise<string>(function runConsumer(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', '--input-type=module', '--eval', script ],
            { timeout: 120_000, env: consumerEnvironment(consumerDirectory), cwd: consumerDirectory },
            function completed(error, stdout, stderr) {
                if (error === null) {
                    resolve(stdout);
                } else {
                    reject(new Error(stderr, { cause: error }));
                }
            }
        );
    });
    scope.assert.equal(output.trim(), 'Packed ESLint plugin passed');
    return scope.assert.collect();
});
