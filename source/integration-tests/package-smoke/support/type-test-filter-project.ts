import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import TypeScript from 'typescript';
import type { TestScope } from '@overkill-dev/test';

const includedSource = `import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { sharedBody } from './shared.mts';
type Inference = string;
function greet(name: string): string { return name; }
export const testNode = suite('included cases', [
    test('select this case', sharedBody),
    test('sibling rejection', scope => {
        scope.assert(types.ofCall(() => greet()).isRejected('argument-count'));
        scope.assert(types.of<Inference>().equal<string>());
        return scope.assert.collect();
    })
]);`;

const sharedSource = `import type { TestScope } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
const value: number = 'unrelated error';
function greet(name: string): string { return name; }
export function sharedBody(scope: TestScope) {
    scope.assert(types.of(value).equal<ProjectNumber>());
    scope.assert(types.ofCall(() => greet()).isRejected('argument-count'));
    return scope.assert.collect();
}
export function unrelatedBody(scope: TestScope) {
    scope.assert(types.ofCall(() => greet()).isRejected('argument-count'));
    return scope.assert.collect();
}`;

const companionSource = `import { test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
export const testNode = test('companion case', scope => {
    scope.assert(types.of<string>().equal<string>());
    return scope.assert.collect();
});`;

const excludedSource = `import { test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
declare global { type ProjectNumber = number; }
function greet(name: string): string { return name; }
export const testNode = test('excluded rejection', scope => {
    scope.assert(types.ofCall(() => greet()).isRejected('argument-count'));
    return scope.assert.collect();
});`;

type ProcessModel = 'in-process' | 'supervised-process';

async function writeIncludedModule(directory: string, entry: string, source: string): Promise<void> {
    const original = 'included.mts';
    await writeFile(join(directory, original), source);
    if (entry !== original) {
        const compiled = TypeScript.transpileModule(source, {
            fileName: original,
            compilerOptions: {
                module: TypeScript.ModuleKind.ESNext,
                target: TypeScript.ScriptTarget.ES2022,
                sourceMap: true
            }
        });
        const script = compiled.outputText.replace(/sourceMappingURL=.*/u, function mappedEntry() {
            return `sourceMappingURL=${entry}.map`;
        });
        await Promise.all([
            writeFile(join(directory, entry), script),
            writeFile(join(directory, `${entry}.map`), compiled.sourceMapText ?? '')
        ]);
    }
}

async function writeFilterProject(directory: string, processModel: ProcessModel): Promise<string> {
    const entry = processModel === 'supervised-process' ? 'bundled-entry.mjs' : 'included.mts';
    const subset = [ entry, 'companion.mts' ];
    const config = `import { defineConfig } from '@overkill-dev/run/config';
import { family } from '@overkill-dev/type-test';
const policy = {
    testFamily: family,
    execution: { processModel: ${JSON.stringify(processModel)}, scheduling: 'serial', maxConcurrency: 1 },
    settings: { projectConfigPath: './tsconfig.json',
        compiler: { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' } }
};
export const config = defineConfig({ profiles: {
    full: { ...policy, files: { include: ${JSON.stringify([ ...subset, 'excluded.mts' ])} } },
    subset: { ...policy, files: { include: ${JSON.stringify(subset)} } }
} });`;
    await Promise.all([
        writeIncludedModule(directory, entry, includedSource),
        writeFile(join(directory, 'shared.mts'), sharedSource),
        writeFile(join(directory, 'companion.mts'), companionSource),
        writeFile(join(directory, 'excluded.mts'), excludedSource),
        writeFile(join(directory, 'overkill.config.js'), config),
        writeFile(
            join(directory, 'tsconfig.json'),
            JSON.stringify({
                compilerOptions: {
                    module: 'NodeNext',
                    target: 'ESNext',
                    strict: true,
                    skipLibCheck: true,
                    noEmit: true,
                    allowImportingTsExtensions: true,
                    types: []
                },
                files: [ 'included.mts', 'shared.mts', 'companion.mts', 'excluded.mts' ]
            })
        )
    ]);
    return entry;
}

async function addExcludedDiagnostic(directory: string): Promise<void> {
    await writeFile(join(directory, 'excluded.mts'), `${excludedSource}\nconst invalid: number = 'wrong';\n`);
}

async function addIncludedDiagnostics(directory: string, entry: string): Promise<void> {
    const source = includedSource.replace('type Inference = string;', 'type Inference = MissingType;').replace(
        "    test('sibling rejection', scope => {",
        "    test('sibling rejection', scope => {\n        const invalid: number = 'wrong';"
    );
    await writeIncludedModule(directory, entry, source);
}

type CliResult = { readonly code: number; readonly stdout: string; readonly stderr: string; };
type FilteringCheck = {
    readonly assert: TestScope['assert'];
    readonly directory: string;
    readonly processModel: ProcessModel;
    readonly run: (args: readonly string[]) => Promise<CliResult>;
};

const title = [ '--title', 'select this' ];
const subsetTitles = [ 'companion case', 'select this case', 'sibling rejection' ];
const selectedTitle = [ 'select this case' ];

function passingTitles(stdout: string): readonly string[] {
    const passed = stdout.split('\n').filter(function isPassingCase(line) {
        return /^✔ .+ \([^)]+\)$/u.test(line);
    });
    return passed
        .map(function passedTitle(line) {
            return line.replaceAll(/^✔ (?:\[[^\n]*\] )?| \([^)]+\)$/gu, '');
        })
        .toSorted(function byTitle(left, right) {
            return left.localeCompare(right, 'en');
        });
}

async function checkPassingSelections(input: FilteringCheck, entry: string): Promise<void> {
    const paths = [ entry, 'companion.mts' ];
    const runs = [
        [
            [ '--profile', 'full' ],
            [ 'companion case', 'excluded rejection', 'select this case', 'sibling rejection' ]
        ],
        [ [ '--profile', 'full', ...title ], selectedTitle ],
        [ [ '--profile', 'subset' ], subsetTitles ],
        [ [ '--profile', 'full', ...paths ], subsetTitles ],
        [ [ '--profile', 'full', ...paths, ...title, '--record' ], selectedTitle ],
        [ [ '--profile', 'subset', ...title ], selectedTitle ]
    ] as const;
    for (const [ args, expected ] of runs) {
        const result = await input.run([ 'run', ...args ]);
        input.assert.equal(result.code, 0, { message: result.stdout + result.stderr });
        input.assert.deepEqual(passingTitles(result.stdout), Array.from(expected));
    }
}

async function detailedRunId(directory: string): Promise<string> {
    const records = join(directory, '.overkill', 'runs');
    const entries = await readdir(records);
    const files = entries.filter(function isRecordFile(file) {
        return file.endsWith('.json');
    });
    for (const file of files) {
        const record: unknown = JSON.parse(await readFile(join(records, file), 'utf8'));
        if (typeof record === 'object' && record !== null && Reflect.get(record, 'detail') === 'detailed') {
            return basename(file, '.json');
        }
    }
    throw new Error('The filtered run did not retain a detailed record.');
}

async function checkRecordedScope(input: FilteringCheck): Promise<void> {
    const replay = await input.run([ 'replay', await detailedRunId(input.directory) ]);
    input.assert.equal(replay.code, 0, { message: replay.stdout + replay.stderr });
    input.assert.deepEqual(passingTitles(replay.stdout), selectedTitle);
}

async function checkFileFlagScope(input: FilteringCheck, entry: string): Promise<void> {
    await addExcludedDiagnostic(input.directory);
    const flag = await input.run([ 'run', '--profile', 'full', '--file', entry, ...title ]);
    input.assert.notEqual(flag.code, 0);
    input.assert.match(flag.stdout + flag.stderr, /excluded\.mts:\d+:\d+: TS2322/u);
}

async function checkIncludedDiagnostics(input: FilteringCheck, entry: string): Promise<void> {
    await addIncludedDiagnostics(input.directory, entry);
    const broken = await input.run([ 'run', '--profile', 'subset', ...title ]);
    const diagnostics = broken.stdout + broken.stderr;
    input.assert.notEqual(broken.code, 0);
    input.assert.match(diagnostics, /included\.mts:\d+:\d+: TS2322/u);
    input.assert.match(diagnostics, /included\.mts:\d+:\d+: TS2304/u);
    input.assert.false(/(?:excluded|shared)\.mts:\d/u.test(diagnostics));
}

export async function checkFileTitleFiltering(input: FilteringCheck): Promise<void> {
    const entry = await writeFilterProject(input.directory, input.processModel);
    await checkPassingSelections(input, entry);
    await checkRecordedScope(input);
    await checkFileFlagScope(input, entry);
    await checkIncludedDiagnostics(input, entry);
}
