import { extname } from 'node:path';
import { execFile } from 'node:child_process';
import { test } from '@overkill-dev/test';

const extension = extname(import.meta.url);
const adapterModule = new URL(
    `../../packages/eslint-test/eslint-test.entry-point${extension}`,
    import.meta.url
);
const engineModule = new URL(`../../packages/engine/engine.entry-point${extension}`, import.meta.url);
const adapterUrl = adapterModule.href;
const engineUrl = engineModule.href;

const script = `
const {defineRuleTests, defineTypeScriptRuleTests, defineConfigTests} = await import(process.argv[1]);
const {createRoot, createTestPlan, execute} = await import(process.argv[2]);
const parserOptions = {cwd: process.cwd(), project: {
 configPath: 'tsconfig.json', files: {
  'tsconfig.json': '{"files":["rule-test.ts","dependency.ts"]}',
  'rule-test.ts': '',
  'dependency.ts': 'export const value = Promise.resolve(1);'
 }
}};
const rule = {meta: {schema: []}, create() {return {};}};
const cases = defineRuleTests({name: 'no filesystem', rule, configs: {}, valid: ['value'],
 invalid: [{code: 'value', errors: 1}]}).examples();
const typedRule = {
 meta: {schema: [], messages: {type: 'Imported promise.'}},
 create(context) {
  const services = context.sourceCode.parserServices;
  const checker = services.program.getTypeChecker();
  return { ExpressionStatement(node) {
   if (checker.typeToString(services.getTypeAtLocation(node.expression)) === 'Promise<number>') {
    context.report({node, messageId: 'type'});
   }
  }};
 }
};
const typed = (await defineTypeScriptRuleTests({name: 'typed', rule: typedRule,
 languageOptions: {parser: 'typescript', parserOptions}, configs: {},
 valid: [], invalid: [{code: 'import { value } from "./dependency"; value;',
  filename: 'rule-test.ts', errors: [{messageId: 'type'}]}]})).examples();
const configs = defineConfigTests({name: 'no filesystem inventory', configs: {base: [{rules: {'no-debugger': 'off'}}]},
 project: {kind: 'virtual', files: {}}, files: [], fixtures: [], generation: [],
 inventories: [{title: 'core', configs: 'all', target: {kind: 'declared'}, completeness: 'all', deprecated: 'allow',
 exclusions: [], catalog: {kind: 'rules', rules: [{ruleId: 'no-debugger', deprecated: false}]}}]}).checks();
const fixtures = defineConfigTests({name: 'no filesystem fixtures',
 configs: {base: [{rules: {'no-debugger': 'error'}}]},
 project: {kind: 'virtual', files: {}}, inventories: [], files: [], generation: [],
 fixtures: [{title: 'file', configs: 'all', source: {kind: 'inline', filename: 'file.js', code: 'debugger;'},
 expect: {kind: 'lint', diagnostics: {kind: 'rule-ids', rules: 'all', expected: ['no-debugger']}}}]}).fixtures();
const plan = createTestPlan(createRoot({title: 'restricted', annotations: {}, controls: {},
 children: [cases, typed, configs, fixtures]}));
process.permission.drop('fs.read');
const result = await execute(plan);
if (result.summary.passed !== 4 || result.summary.failed !== 1 || result.runnerErrors.length !== 0) {
 throw new Error(JSON.stringify(result));
}
console.log('restricted ESLint examples passed');
`;

export const testNode = test(
    'ESLint passing and failing examples need no filesystem capability',
    async function (scope) {
        const output = await new Promise<string>(function restrictedChild(resolve, reject) {
            execFile(
                process.execPath,
                [
                    '--disable-warning=PERM0004',
                    '--permission',
                    '--no-permission-audit',
                    '--allow-fs-read=*',
                    '--input-type=module',
                    '--eval',
                    script,
                    adapterUrl,
                    engineUrl
                ],
                { timeout: 120_000 },
                function completed(error, stdout, stderr) {
                    if (error === null) {
                        resolve(stdout);
                    } else {
                        reject(new Error(stderr, { cause: error }));
                    }
                }
            );
        });
        scope.assert.equal(output.trim(), 'restricted ESLint examples passed');
        return scope.assert.collect();
    }
);
