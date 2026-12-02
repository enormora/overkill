import type { BigIntStats } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isPathInside } from './path-containment.ts';

async function resolveProjectTypeScript(cwd: string): Promise<string | null> {
    try {
        return await realpath(createRequire(resolve(cwd, 'package.json')).resolve('typescript'));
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

async function readPathStatus(path: string): Promise<BigIntStats | 'missing' | null> {
    try {
        return await stat(path, { bigint: true });
    } catch (error: unknown) {
        return error instanceof Error && Reflect.get(error, 'code') === 'ENOENT' ? 'missing' : null;
    }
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

    // TypeScript probes the opposite-case spelling of its own entry point on import.
    const probe = swapAsciiCase(entry);
    return !probe.includes('*') && await canGrantProbe(entry, probe) ? probe : null;
}
