import type { BigIntStats } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isPathInside } from './path-containment.ts';

async function readPathStatus(path: string): Promise<BigIntStats | 'missing' | null> {
    try {
        return await stat(path, { bigint: true });
    } catch (error: unknown) {
        return error instanceof Error && Reflect.get(error, 'code') === 'ENOENT' ? 'missing' : null;
    }
}

async function findESLintTestManifest(cwdRequire: ReturnType<typeof createRequire>): Promise<string | null> {
    const packageName = '@overkill-dev/eslint-test';
    const locations = cwdRequire.resolve.paths(packageName) ?? [];
    for (const location of locations) {
        const manifest = resolve(location, packageName, 'package.json');
        const status = await readPathStatus(manifest);
        if (status !== null && status !== 'missing' && status.isFile()) {
            return manifest;
        }
    }
    return null;
}

async function resolveConverterManifest(eslintTestManifest: string | null): Promise<string | null> {
    if (eslintTestManifest === null) {
        return null;
    }
    try {
        const manifest = await realpath(eslintTestManifest);
        return createRequire(manifest).resolve('@typescript-eslint/typescript-estree/package.json');
    } catch {
        return null;
    }
}

async function resolveProjectTypeScript(cwd: string): Promise<string | null> {
    const manifest = resolve(cwd, 'package.json');
    const eslintTestManifest = await findESLintTestManifest(createRequire(manifest));
    const base = await resolveConverterManifest(eslintTestManifest) ?? manifest;
    try {
        return await realpath(createRequire(base).resolve('typescript'));
    } catch {
        return null;
    }
}

function swapAsciiCase(path: string): string {
    return path.replaceAll(/[A-Za-z]/gu, function swapLetter(letter) {
        const uppercase = letter.toUpperCase();
        return letter === uppercase ? letter.toLowerCase() : uppercase;
    });
}

function areSameFile(
    candidate: Readonly<BigIntStats>,
    compiler: Readonly<BigIntStats> | 'missing' | null
): boolean {
    return compiler !== null && compiler !== 'missing' && candidate.dev === compiler.dev &&
        candidate.ino === compiler.ino;
}

async function canGrantProbe(entry: string, probe: string): Promise<boolean> {
    const candidate = await readPathStatus(probe);
    if (candidate === 'missing') {
        return true;
    }
    if (candidate?.isFile() !== true) {
        return false;
    }

    return areSameFile(candidate, await readPathStatus(entry));
}

export async function resolveTypeScriptBootstrapRead(
    cwd: string,
    permissionRoots: readonly string[]
): Promise<string | null> {
    if (process.platform === 'win32') {
        return null;
    }
    const entry = await resolveProjectTypeScript(cwd);
    if (
        entry === null || permissionRoots.every(function (root) {
            return !isPathInside(root, entry);
        })
    ) {
        return null;
    }

    // The classic TypeScript runtime probes the opposite-case entry path during import.
    // Remove this grant when the runtime stops probing or the parser no longer loads it.
    const probe = swapAsciiCase(entry);
    return !probe.includes('*') && await canGrantProbe(entry, probe) ? probe : null;
}
