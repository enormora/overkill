import type { Dirent } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { InstalledFiles } from './project-file-tree.ts';

type PackageRequest = {
    readonly name: string;
    readonly from: string;
    readonly requirement: 'optional' | 'required';
};
type InstalledPackage = {
    readonly location: string;
    readonly directory: string;
    readonly files: readonly (readonly [string, string])[];
};

const manifestSchema = z.object({
    dependencies: z.record(z.string(), z.string()).default({}),
    peerDependencies: z.record(z.string(), z.string()).default({})
});

async function isDirectory(directory: string): Promise<boolean> {
    try {
        const status = await stat(directory);
        return status.isDirectory();
    } catch (error) {
        if (error instanceof Error && Reflect.get(error, 'code') === 'ENOENT') {
            return false;
        }
        throw error;
    }
}

async function findPackage(name: string, from: string): Promise<string | null> {
    const candidate = path.join(from, 'node_modules', name);
    if (await isDirectory(candidate)) {
        return candidate;
    }
    const parent = path.dirname(from);
    return parent === from ? null : await findPackage(name, parent);
}

function isTypeSource(entry: Readonly<Dirent>): boolean {
    return entry.isFile() && /\.(?:d\.[cm]?ts|json)$/u.test(entry.name);
}

async function readTypeSources(directory: string): Promise<InstalledPackage['files']> {
    const entries = await readdir(directory, { withFileTypes: true });
    const files: (readonly [string, string])[] = [];
    for (const entry of entries) {
        const filename = path.join(directory, entry.name);
        if (entry.name !== 'node_modules' && entry.isDirectory()) {
            files.push(...await readTypeSources(filename));
        }
        if (isTypeSource(entry)) {
            files.push([ filename, await readFile(filename, 'utf8') ]);
        }
    }
    return files;
}

async function readDependencies(directory: string): Promise<readonly PackageRequest[]> {
    const manifest: unknown = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
    const { dependencies, peerDependencies } = manifestSchema.parse(manifest);
    return [
        ...Object.keys(dependencies).map(function requireDependency(name): PackageRequest {
            return { name, from: directory, requirement: 'required' };
        }),
        ...Object.keys(peerDependencies).map(function requestPeer(name): PackageRequest {
            return { name, from: directory, requirement: 'optional' };
        })
    ];
}

async function locatePackage(request: PackageRequest): Promise<string | null> {
    const location = await findPackage(request.name, request.from);
    if (location === null && request.requirement === 'required') {
        throw new TypeError(`Package ${request.name} is not installed for ${request.from}.`);
    }
    return location;
}

async function readRequestedPackages(
    requests: readonly PackageRequest[],
    installed: readonly InstalledPackage[]
): Promise<readonly InstalledPackage[]> {
    const [ request, ...remaining ] = requests;
    if (request === undefined) {
        return installed;
    }
    const location = await locatePackage(request);
    if (location === null) {
        return await readRequestedPackages(remaining, installed);
    }
    const directory = await realpath(location);
    const isKnown = installed.some(function sharesDirectory(known) {
        return known.directory === directory;
    });
    return await readRequestedPackages(
        isKnown ? remaining : [ ...remaining, ...await readDependencies(directory) ],
        [ ...installed, { location, directory, files: isKnown ? [] : await readTypeSources(directory) } ]
    );
}

export async function readInstalledTypePackages(root: string, names: readonly string[]): Promise<InstalledFiles> {
    const requests = names.map(function requirePackage(name): PackageRequest {
        return { name, from: root, requirement: 'required' };
    });
    const packages = await readRequestedPackages(requests, []);
    return {
        files: new Map(packages.flatMap(function sources({ files }) {
            return files;
        })),
        linkedDirectories: new Map(
            packages
                .filter(function isLinked({ location, directory }) {
                    return location !== directory;
                })
                .map(function link({ location, directory }) {
                    return [ location, directory ];
                })
        )
    };
}
