import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm, mkdir, chmod } from 'node:fs/promises';
import { basename, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { TestScope } from '@overkill-dev/test';
import { readProcessEnvironment } from '../run/node-host-readers.ts';
import type { TypeTestSettings } from '../packages/type-test/profile-settings.ts';
import { integrationSdkBuild } from './integration-sdk-build.ts';

const readOnlyProjectMode = 0o555;
const writableProjectMode = 0o755;

type NativeProjectModules = {
    readonly engine: string;
    readonly authoring: string;
    readonly assertions: string;
    readonly compiler: string;
    readonly resources: string;
    readonly profile: string;
};

function nativeProjectModules(packages: string, extension: 'js' | 'ts'): NativeProjectModules {
    function modulePath(name: string): string {
        return join(packages, `${name}.${extension}`);
    }
    return {
        engine: modulePath('engine/engine.entry-point'),
        authoring: modulePath('test/test.entry-point'),
        assertions: modulePath('type-test/type-test.entry-point'),
        compiler: modulePath('type-test/compiler-plan'),
        resources: modulePath('test/resources.entry-point'),
        profile: modulePath('type-test/profile.entry-point')
    };
}

const sourceModules = nativeProjectModules(resolvePath(import.meta.dirname, '../packages'), 'ts');
const fixtureModules = integrationSdkBuild === null
    ? sourceModules
    : nativeProjectModules(fileURLToPath(integrationSdkBuild), 'js');

export const nativeTypeAssertionModulePath = fixtureModules.assertions;

const checkerFactsVersion = 3;
const completionsSchema = z.array(z.object({ title: z.string(), verdict: z.string() }));
const identitiesVariantSchema = z.object({ case: z.object({ title: z.string() }) });
const identitiesSchema = z.array(identitiesVariantSchema);
const ownersVariantSchema = z.object({ case: z.object({ title: z.string() }) });
const issuesVariantSchema = z.object({
    reason: z.string(),
    location: z.object({ kind: z.string() }),
    owner: ownersVariantSchema
});
const issuesSchema = z.array(issuesVariantSchema);
const ownersSchema = z.array(ownersVariantSchema);
const evidenceVariantSchema = z.object({
    path: z.string(),
    line: z.number(),
    column: z.number(),
    owners: ownersSchema
});
const evidenceSchema = z
    .array(evidenceVariantSchema);
const compilersVariantSchema = z.object({
    issues: issuesSchema,
    evidence: evidenceSchema
        .optional()
});
const compilersSchema = z.array(compilersVariantSchema);
const checkerFactsSchema = z
    .object({
        version: z.literal(checkerFactsVersion),
        identities: identitiesSchema,
        compilers: compilersSchema
    });
const resultSchema = z
    .object({
        status: z.enum([ 'passed', 'failed' ]),
        summary: z.object({ passed: z.number(), failed: z.number(), skipped: z.number(), inconclusive: z.number() }),
        titles: z.array(z.string()),
        errors: z.array(z.string()),
        bodyCalls: z.number(),
        compilerVersions: z.array(z.string()),
        artifactCount: z.number(),
        logicalCaseCount: z.number(),
        diagnostics: z.array(z.string()),
        durations: z.array(z.number()),
        events: z.array(z.string()),
        phase: z.enum([ 'prepare', 'collect', 'execute' ]),
        completions: completionsSchema,
        checkerFacts: checkerFactsSchema.nullable()
    })
    .readonly();
export type NativeProjectResult = z.infer<typeof resultSchema>;
type ProjectChange = 'config' | 'identity' | 'source';
type TypeDirective = { readonly packageName: string; readonly declaration: string; };
type ProjectRequest = {
    readonly compiler: TypeTestSettings['compiler'];
    readonly directive: TypeDirective | null;
    readonly definitions: string;
    readonly titles: readonly string[] | null;
    readonly compiled: boolean;
    readonly change: ProjectChange | null;
    readonly modules: NativeProjectModules;
    readonly checkUnusedLocals: boolean;
};

function executionSource(request: ProjectRequest, sourceName: string): string {
    if (request.change === null) {
        const caseSelection = request.titles === null
            ? 'prepared.testPlan.cases.map(c=>c.workId)'
            : `${JSON.stringify(request.titles)}.flatMap(title=>prepared.testPlan.cases
                .filter(c=>c.id.title===title).map(c=>c.workId))`;
        return String.raw`let result;
try {
const signal = new AbortController().signal;
await using prepared = await engine.prepareFamily({testPlan:engine.createTestPlan(root),testFamily:family,
    settings:{projectConfigPath:import.meta.dirname+'/tsconfig.json',compiler:${JSON.stringify(request.compiler)}},
    projectRoot:import.meta.dirname,signal});
const workIds=${caseSelection};
phase='collect';
const collected=await prepared.collect({workIds,signal});
if(process.argv[2]==='edit-after-collection') {
    const {appendFile}=await import('node:fs/promises');
    await appendFile(import.meta.dirname+'/dependency.ts','\nexport const invalid: number = "wrong";');
}
phase='execute';
result=await engine.execute(collected,{signal,debug:{mode:'off'},retryPolicy:null,reporters:[reporter],
    execution:{mode:'serial-in-process'},runFacts:{},startedAt:new Date().toISOString()});
} catch(error) {
result=engine.createRunResult(engine.createTestPlan(root),[],[{subtype:'loader',cause:error,message:String(error),
    attributedTo:null,attributedToAttempt:null,diagnostics:[]}],{startedAtMicroseconds:0,completedAtMicroseconds:0,
    testExecutionWallTimeMicroseconds:0,processUsage:null,planStatus:'planned'});
}`;
    }
    const changedFile = request.change === 'source' ? sourceName : 'tsconfig.json';
    const path = `import.meta.dirname+'/' + ${JSON.stringify(changedFile)}`;
    const change = request.change === 'identity'
        ? `plan={...plan,cases:[{...plan.cases[0],workId:{...plan.cases[0].workId,
    familyVariant:{family:'@overkill-dev/type-test',key:'typescript@0.0.0'}}},...plan.cases.slice(1)]};`
        : String.raw`await appendFile(${path},'\n');`;
    return `const settings={projectConfigPath:import.meta.dirname+'/tsconfig.json',
    compiler:{kind:'package',specifier:'typescript-beta',version:'7.1.0-beta'}};
const signal=new AbortController().signal;
await using prepared=await engine.prepareFamily({testPlan:engine.createTestPlan(root),testFamily:family,settings,
    projectRoot:import.meta.dirname,signal});
let plan=prepared.testPlan;
const {appendFile}=await import('node:fs/promises');
${change}
let result;
try {
phase='collect';
const collected=await prepared.collect({workIds:plan.cases.map(c=>c.workId),signal});
phase='execute';
result=await engine.execute(collected,{signal,debug:{mode:'off'},retryPolicy:null,reporters:[],
    execution:{mode:'serial-in-process'},runFacts:{},startedAt:new Date().toISOString()});
} catch(error) {
result=engine.createRunResult(plan,[],[{subtype:'loader',cause:error,message:String(error),attributedTo:null,
    attributedToAttempt:null,diagnostics:[]}],{startedAtMicroseconds:0,completedAtMicroseconds:0,
    testExecutionWallTimeMicroseconds:0,processUsage:null,planStatus:'planned'});
}`;
}

function authoredSource(request: ProjectRequest): string {
    const { modules } = request;
    const prefix = request.directive === null
        ? ''
        : `#!/usr/bin/env node\n/// <reference types=${JSON.stringify(request.directive.packageName)} />\n`;
    return `${prefix}import * as engine from ${JSON.stringify(modules.engine)};
import { test, suite, table, defineMacro, defineParameterizedTestBody } from ${JSON.stringify(modules.authoring)};
import { types } from ${JSON.stringify(modules.assertions)};
import { prepare as prepareCompilerPlan } from ${JSON.stringify(modules.compiler)};
import { defineResource, withResource } from ${JSON.stringify(modules.resources)};
import { family } from ${JSON.stringify(modules.profile)};
const metadata = { annotations: {}, controls: {}, definitionLocations: [{ kind: 'unknown' }] } as const;
let bodyCalls = 0;
export const events: string[] = [];
${request.definitions}
export const root = engine.createRoot({ title: 'native', annotations: {}, controls: {}, children: nodes });
export function readBodyCalls() { return bodyCalls; }
`;
}

function driverSource(request: ProjectRequest, sourceName: string, entryName: string): string {
    const { modules } = request;
    return `import * as engine from ${JSON.stringify(modules.engine)};
import { family } from ${JSON.stringify(modules.profile)};
import { root,readBodyCalls,events } from ${JSON.stringify(`./${entryName}`)};
let phase = 'prepare';
const completions = [];
const reporter = engine.defineReporter(() => ({
    kind:'real-time',name:'type-test fixture',sinks:[{kind:'memory'}],onFinish:null,dispose:null,
    onEvent(event) {
        if(event.kind==='test-start'||event.kind==='test-end') events.push(event.kind);
        if(event.kind==='test-end') completions.push({title:event.case.title,verdict:event.verdict});
    }
}));
${executionSource(request, sourceName)}
const checkerArtifact = result.artifacts.find(artifact=>artifact.payload.kind==='adapter'&&
    artifact.payload.adapter==='@overkill-dev/type-test');
const facts = checkerArtifact?.payload.kind==='adapter'
    ? checkerArtifact.payload.facts
    : null;
console.log(JSON.stringify({
    status: result.status, summary: result.summary, titles: result.perTest.map(r => r.id.title),
    errors: result.runnerErrors.map(r => r.message), bodyCalls: readBodyCalls(), events, phase,
    durations: result.perTest.map(r => r.durationMicroseconds),
    compilerVersions: result.perTest.map(r =>
        r.workId.familyVariant?.key.replace('typescript@', '') ?? 'missing'),
    artifactCount: result.artifacts.length,
    completions,
    checkerFacts: facts===null ? null : {
        version:facts.version,identities:facts.identities,
        compilers:facts.compilers.map(({issues,evidence})=>({issues,evidence}))
    },
    logicalCaseCount: new Set(result.perTest.map(r => JSON.stringify(r.id))).size,
    diagnostics: result.perTest.flatMap(r => r.outcome?.kind === 'fail'
        ? r.outcome.failures.flatMap(f => f.kind === 'assertion' ? f.checks.map(c => c.summary) : [f.kind]) : [])
}));`;
}

async function executeProject(path: string, temporaryDirectory: string, args: readonly string[]): Promise<string> {
    return new Promise(function execute(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', '--enable-source-maps', path, ...args ],
            { timeout: 90_000, env: { ...readProcessEnvironment(process), TMPDIR: temporaryDirectory } },
            function completed(error, stdout, stderr) {
                if (error !== null) {
                    reject(
                        new Error(
                            `Type-test fixture failed (${error.code ?? error.signal ?? 'unknown exit'}): ${
                                stderr.length === 0 ? error.message : stderr
                            }`,
                            { cause: error }
                        )
                    );
                    return;
                }
                resolve(stdout);
            }
        );
    });
}

async function writeCompiledProject(directory: string, sourceName: string, source: string): Promise<string> {
    const { default: TypeScript } = await import('typescript');
    const emitted = TypeScript.transpileModule(source, {
        fileName: sourceName,
        compilerOptions: {
            target: TypeScript.ScriptTarget.ES2022,
            module: TypeScript.ModuleKind.ESNext,
            sourceMap: true,
            inlineSources: true
        }
    });
    const script = emitted.outputText.replace(/sourceMappingURL=.*/u, 'sourceMappingURL=cases.js.map');
    await writeFile(join(directory, 'cases.js'), script);
    await writeFile(join(directory, 'cases.js.map'), emitted.sourceMapText ?? '');
    return join(directory, 'cases.js');
}

async function writeDirectiveTypePackage(directory: string, directive: TypeDirective): Promise<void> {
    const types = join(directory, 'node_modules', '@types', directive.packageName);
    await mkdir(types, { recursive: true });
    await writeFile(join(types, 'index.d.ts'), directive.declaration);
    await writeFile(
        join(types, 'package.json'),
        JSON.stringify({ name: `@types/${directive.packageName}`, version: '1.0.0', types: 'index.d.ts' })
    );
}

async function writeCompilerConfig(directory: string, request: ProjectRequest, sourceName: string): Promise<void> {
    const config = {
        compilerOptions: {
            target: 'ESNext',
            lib: [ 'ESNext' ],
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            jsx: 'preserve',
            strict: true,
            skipLibCheck: true,
            noEmit: true,
            noUnusedLocals: request.checkUnusedLocals,
            allowImportingTsExtensions: true,
            types: request.modules === sourceModules ? [ 'node' ] : [],
            ...request.directive === null ? {} : {
                typeRoots: [ join(directory, 'node_modules', '@types'), resolvePath('node_modules', '@types') ]
            }
        },
        files: [ sourceName ]
    };
    if (request.directive !== null) {
        await writeDirectiveTypePackage(directory, request.directive);
    }
    await writeFile(join(directory, 'tsconfig.json'), JSON.stringify(config));
}

async function writeProject(directory: string, request: ProjectRequest): Promise<string> {
    const sourceName = request.compiled ? 'cases.tsx' : 'cases.ts';
    const source = authoredSource(request);
    await writeCompilerConfig(directory, request, sourceName);
    await writeFile(join(directory, sourceName), source);
    await writeFile(
        join(directory, 'dependency.ts'),
        `
import type { TestScope } from ${JSON.stringify(request.modules.engine)};
import { types } from ${JSON.stringify(request.modules.assertions)};
export type Value = { readonly value: string };
export function importedBody(scope: TestScope) {
    throwIfExecuted();
    scope.assert(types.equal<Value, { readonly value: string }>());
    return scope.assert.collect();
}
function throwIfExecuted(): void { throw new Error('Imported static body ran.'); }
`
    );
    const entry = request.compiled
        ? await writeCompiledProject(directory, sourceName, source)
        : join(directory, sourceName);
    const driver = join(directory, 'driver.mjs');
    await writeFile(driver, driverSource(request, sourceName, basename(entry)));
    return driver;
}

type NativeProject = {
    readonly directory: string;
    readonly path: string;
    readonly temporaryDirectory: string;
};

async function createProject(cleanup: TestScope['cleanup'], request: ProjectRequest): Promise<NativeProject> {
    await mkdir(join(process.cwd(), 'target'), { recursive: true });
    const directory = await mkdtemp(join(process.cwd(), 'target/native-type-'));
    cleanup(async function removeProject() {
        await chmod(directory, writableProjectMode);
        await rm(directory, { recursive: true, force: true });
    });
    const path = await writeProject(directory, request);
    const temporaryDirectory = join(directory, 'temporary');
    await mkdir(temporaryDirectory);
    if (request.change === null) {
        await chmod(directory, readOnlyProjectMode);
    }
    return { directory, path, temporaryDirectory };
}

async function projectResult(project: NativeProject, args: readonly string[]): Promise<NativeProjectResult> {
    return resultSchema.parse(JSON.parse(await executeProject(project.path, project.temporaryDirectory, args)));
}

async function runProject(cleanup: TestScope['cleanup'], request: ProjectRequest): Promise<NativeProjectResult> {
    return await projectResult(await createProject(cleanup, request), []);
}

function createNativeProjectRequest(definitions: string, titles: readonly string[] | null): ProjectRequest {
    return {
        compiler: { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' },
        definitions,
        titles,
        compiled: false,
        change: null,
        modules: fixtureModules,
        checkUnusedLocals: false,
        directive: null
    };
}

export async function runNativeProject(
    cleanup: TestScope['cleanup'],
    definitions: string,
    titles: readonly string[] | null
): Promise<NativeProjectResult> {
    return await runProject(cleanup, createNativeProjectRequest(definitions, titles));
}

export async function runTypeProjectCheckingUnusedImports(
    cleanup: TestScope['cleanup'],
    definitions: string
): Promise<NativeProjectResult> {
    return await runProject(cleanup, {
        ...createNativeProjectRequest(definitions, null),
        checkUnusedLocals: true
    });
}

export async function recheckNativeProject(
    cleanup: TestScope['cleanup'],
    definitions: string
): Promise<readonly [NativeProjectResult, NativeProjectResult, NativeProjectResult, NativeProjectResult]> {
    const project = await createProject(cleanup, createNativeProjectRequest(definitions, null));
    const initial = await projectResult(project, []);
    const repeat = await projectResult(project, []);
    const drift = await projectResult(project, [ 'edit-after-collection' ]);
    return [ initial, repeat, drift, await projectResult(project, []) ];
}

export async function runCompiledTypeProject(
    cleanup: TestScope['cleanup'],
    definitions: string,
    titles: readonly string[] | null
): Promise<NativeProjectResult> {
    return await runProject(cleanup, { ...createNativeProjectRequest(definitions, titles), compiled: true });
}

export async function runChangedTypeProject(
    cleanup: TestScope['cleanup'],
    definitions: string,
    change: ProjectChange
): Promise<NativeProjectResult> {
    return await runProject(cleanup, { ...createNativeProjectRequest(definitions, null), change });
}

export async function runPrefixedTypeProject(
    cleanup: TestScope['cleanup'],
    definitions: string,
    directive: TypeDirective
): Promise<NativeProjectResult> {
    return await runProject(cleanup, {
        ...createNativeProjectRequest(definitions, null),
        directive
    });
}

export async function runMatrixTypeProject(
    cleanup: TestScope['cleanup'],
    definitions: string
): Promise<NativeProjectResult> {
    return await runProject(cleanup, {
        ...createNativeProjectRequest(definitions, null),
        compiler: {
            kind: 'matrix',
            compilers: [
                { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' },
                { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' },
                { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' }
            ]
        }
    });
}
