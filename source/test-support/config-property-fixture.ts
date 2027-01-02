import { symlink } from 'node:fs/promises';
import path from 'node:path';
import type { TestScope } from '@overkill-dev/test';
import type { RunCommand } from '../packages/run/run.entry-point.ts';
import { integrationSdkEntryPoint } from './integration-sdk.ts';
import { replayProject, writeReplayCase, type ReplayProject } from './replay-project-fixture.ts';
import { replayWitnessPropertyUrl } from './replay-witness-fixture.ts';

const adapterUrl = integrationSdkEntryPoint('eslint-test/eslint-test.entry-point').href;
const parserUrl = import.meta.resolve('@typescript-eslint/parser');
export const generatedInput = "gen.constant(null).map(() => ({filename: 'file.js', code: 'debugger;', files: {}}))";
export const generatedConfigCase = `
import {defineConfigTests} from ${JSON.stringify(adapterUrl)};
import {gen} from ${JSON.stringify(replayWitnessPropertyUrl)};
const project = {kind: 'virtual', files: {}};
export const testNode = defineConfigTests({
 name: 'config laws', project, inventories: [], files: [], fixtures: [],
 configs: {base: [{rules: {'no-debugger': 'error'}}]},
 generation: [{title: 'generated source', configs: 'all', project,
  generator: {kind: 'custom', input: ${generatedInput}},
  contracts: [{kind: 'crash-freedom'}]
 }]
}).properties();
`;
export const typeAwareConfigCase = String.raw`
import * as parser from ${JSON.stringify(parserUrl)};
import {defineConfigTests, loadTypeScriptProject} from ${JSON.stringify(adapterUrl)};
import {gen} from ${JSON.stringify(replayWitnessPropertyUrl)};
const requireNumber = {meta: {schema: []}, create({sourceCode: {parserServices}}) {
 const checker = parserServices.program.getTypeChecker();
 return {VariableDeclarator(node) {
  const type = checker.typeToString(parserServices.getTypeAtLocation(node.id));
  if (type !== 'number') throw new Error('Unexpected type ' + type);
 }};
}};
const project = await loadTypeScriptProject({root: import.meta.dirname, files: [], packages: [], virtualFiles: {
 'tsconfig.json': JSON.stringify({compilerOptions: {strict: true, types: [], lib: ['es2024']}, include: ['*.ts']})
}});
export const testNode = defineConfigTests({
 name: 'typed config laws', project, inventories: [], files: [], fixtures: [],
 configs: {base: [{
  files: ['**/*.ts'],
  languageOptions: {parser, parserOptions: {projectService: true, tsconfigRootDir: import.meta.dirname}},
  plugins: {types: {rules: {number: requireNumber}}},
  rules: {'types/number': 'error', 'no-var': 'error'}
 }]},
 generation: [{title: 'generated types', configs: 'all', project,
  generator: {kind: 'custom', input: gen.integer({min: 0, max: 9}).map(value => ({
   filename: 'entry.ts', code: "import {count} from './support';\nconst value = count;",
   files: {'support.ts': 'export const count: number = ' + value + ';'}
  }))}
 }]
}).properties();
`;

export async function configPropertyProject(cleanup: TestScope['cleanup'], source: string): Promise<ReplayProject> {
    const project = await replayProject(cleanup, {
        testFamily: 'property',
        files: { include: [ 'case.test.ts' ] },
        execution: { processModel: 'supervised-process', scheduling: 'serial' },
        property: { newTrials: 2, maxAutomaticEdges: 0, maxExhaustiveValues: 0, maxWork: 100_000 },
        timeouts: { collectionMilliseconds: 60_000, softMilliseconds: 30_000, hardMilliseconds: 35_000 }
    });
    await symlink(path.resolve('node_modules'), path.join(project.cwd, 'node_modules'));
    await writeReplayCase(project, source);
    const command: RunCommand = { ...project.command, request: { ...project.command.request, record: false } };
    return { cwd: command.cwd, command };
}
