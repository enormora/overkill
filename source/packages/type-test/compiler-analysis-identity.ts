import { createHash, hash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import {
    resolveSourceLocation,
    workIdentityKey,
    type FamilyPreparationInput,
    type TestBodyOrigin
} from '../engine/engine.entry-point.ts';
import { isTableBodyOrigin } from '../../engine/test-body.ts';
import { packageMetadata } from '../../package-version.ts';
import { ownsTypeTableBody } from './type-table.ts';
import type { TypeTestSettings } from './profile-settings.ts';

const formatVersion = 2;

function isBackendModule(name: string): boolean {
    return /\.(?:js|ts)$/u.test(name) && !/\.(?:test|type-test|d)\.ts$/u.test(name);
}

async function backendModules(root: URL): Promise<readonly string[]> {
    const entries = await readdir(root, { withFileTypes: true });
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

async function backendIdentity(): Promise<string | null> {
    const metadata = await packageMetadata(import.meta.url);
    if (metadata === null) {
        return null;
    }
    const root = new URL('./', import.meta.url);
    const names = await backendModules(root);
    const contents = await Promise.all(names.map(async function source(name) {
        return await readFile(new URL(name, root));
    }));
    return fingerprintBackend(
        JSON.stringify([ formatVersion, process.versions.node, process.versions.v8, metadata, names ]),
        contents
    );
}

export async function compilerAnalysisIdentity(): Promise<string | null> {
    try {
        return await backendIdentity();
    } catch {
        return null;
    }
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
            input.testPlan.cases.map(function work(testCase) {
                return workIdentityKey(testCase.workId);
            }),
            input.testPlan.discoveredCases.map(discoveredWorkIdentity)
        ])
    );
}
