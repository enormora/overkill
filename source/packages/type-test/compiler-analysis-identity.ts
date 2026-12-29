import { createHash, hash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { isTableBodyOrigin } from '../../test-backbone/test-body.ts';
import { packageMetadata } from '../../package-version.ts';
import {
    resolveSourceLocation,
    workIdentityKey,
    type FamilyPreparationInput,
    type TestBodyOrigin
} from '../engine/engine.entry-point.ts';
import { ownsTypeTableBody } from './type-table.ts';
import type { TypeTestSettings } from './profile-settings.ts';
import { discoveredModulePaths } from './diagnostic-scope.ts';

const formatVersion = 2;
export type BackendModuleEntry = Pick<Dirent, 'isFile' | 'name'>;
export type CompilerIdentityRuntime = {
    readonly versions: Readonly<Pick<typeof process.versions, 'node' | 'v8'>>;
    readonly metadata: typeof packageMetadata;
    readonly entries: (root: URL) => Promise<readonly BackendModuleEntry[]>;
    readonly read: (source: URL) => Promise<Buffer>;
};

function isBackendModule(name: string): boolean {
    return /\.(?:js|ts)$/u.test(name) && !/\.(?:test|type-test|d)\.ts$/u.test(name);
}

function backendModules(entries: readonly BackendModuleEntry[]): readonly string[] {
    const modules = entries.filter(function backendModule(entry) {
        return isBackendModule(entry.name);
    });
    if (
        modules.some(function isNonRegular(entry) {
            return !entry.isFile();
        })
    ) {
        throw new Error('Compiler evidence caching requires regular backend files.');
    }
    return modules
        .map(function name(entry) {
            return entry.name;
        })
        .toSorted(function compareNames(left, right) {
            return left.localeCompare(right, 'en');
        });
}

function fingerprintBackend(metadata: string, contents: readonly Buffer[]): string {
    const digest = createHash('sha256');
    digest.update(metadata);
    for (const content of contents) {
        digest.update(JSON.stringify(content.length));
        digest.update(':');
        digest.update(content);
    }
    return digest.digest('hex');
}

async function backendIdentity(runtime: CompilerIdentityRuntime): Promise<string | null> {
    const metadata = await runtime.metadata(import.meta.url);
    if (metadata === null) {
        return null;
    }
    const root = new URL('./', import.meta.url);
    const names = backendModules(await runtime.entries(root));
    const contents = await Promise.all(names.map(async function source(name) {
        return await runtime.read(new URL(name, root));
    }));
    return fingerprintBackend(
        JSON.stringify([ formatVersion, runtime.versions.node, runtime.versions.v8, metadata, names ]),
        contents
    );
}

export async function compilerAnalysisIdentityUsing(runtime: CompilerIdentityRuntime): Promise<string | null> {
    try {
        return await backendIdentity(runtime);
    } catch {
        return null;
    }
}

const compilerIdentityRuntime: CompilerIdentityRuntime = {
    versions: process.versions,
    metadata: packageMetadata,
    async entries(root) {
        return await readdir(root, { withFileTypes: true });
    },
    read: readFile
};

export async function compilerAnalysisIdentity(): Promise<string | null> {
    return await compilerAnalysisIdentityUsing(compilerIdentityRuntime);
}

function originIdentity(origin: TestBodyOrigin): readonly unknown[] {
    const location = resolveSourceLocation(origin.location);
    return isTableBodyOrigin(origin)
        ? [ location, origin.tableIndex, ownsTypeTableBody(origin.body) ]
        : [ location ];
}

function bodyIdentity(origin: TestBodyOrigin | null): readonly unknown[] | null {
    if (origin === null) {
        return null;
    }
    const identity = originIdentity(origin);
    return isTableBodyOrigin(origin) && origin.forwarded !== null
        ? [ identity, originIdentity(origin.forwarded) ]
        : [ identity ];
}

type CompilerInput = FamilyPreparationInput<TypeTestSettings>;
type Case = CompilerInput['testPlan']['cases'][number];

function discoveredWorkIdentity(testCase: Case): readonly unknown[] {
    const { execution } = testCase;
    return [
        testCase.workId,
        testCase.testFamily,
        testCase.controls,
        bodyIdentity(testCase.bodyOrigin),
        execution.kind === 'skip' ? execution : execution.bodyMode
    ];
}

export function compilerAnalysisKey(input: CompilerInput, settings: TypeTestSettings, identity: string): string {
    return hash(
        'sha256',
        JSON.stringify([
            identity,
            input.projectRoot,
            settings,
            discoveredModulePaths(input.testPlan, input.projectRoot),
            input.testPlan.cases.map(function work(testCase) {
                return workIdentityKey(testCase.workId);
            }),
            input.testPlan.discoveredCases.map(discoveredWorkIdentity)
        ])
    );
}
