import { readFile } from 'node:fs/promises';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { z } from 'zod/v4';
import { inPageModules } from '../../../browser/in-page-modules.ts';
import { stripSourceTypes } from '../../../run/worker-startup-transform.ts';

const projectRootUrl = new URL('../../../../', import.meta.url);
const projectRoot = fileURLToPath(projectRootUrl);
const servedDirectories = [ 'source', 'node_modules' ] as const;
const sourceEntryPoints: ReadonlyMap<string, string> = new Map([
    [ '@overkill-dev/test/in-page', '/source/packages/test/in-page.entry-point.ts' ],
    [ '@overkill-dev/test/resources/in-page', '/source/packages/test/resources-in-page.entry-point.ts' ]
]);
const externalPackages = [ '@enormora/clock', '@noble/hashes', 'pure-rand' ] as const;
const externalModules = [ 'diff/lib/patch/create.js', 'ts-pattern', 'zod/v4' ] as const;
const packageSchema = z.object({ exports: z.record(z.string(), z.unknown()) });

type ImportEntry = readonly [specifier: string, path: string];

export function servedPath(moduleUrl: string): string {
    return moduleUrl.replace(projectRootUrl.href, '/');
}

function locateExternalModule(specifier: string): ImportEntry {
    return [ specifier, servedPath(import.meta.resolve(specifier)) ];
}

async function listPackageModules(name: string): Promise<readonly string[]> {
    const manifest = await readFile(join(projectRoot, 'node_modules', name, 'package.json'), 'utf8');
    const { exports } = packageSchema.parse(JSON.parse(manifest));
    return Object
        .keys(exports)
        .filter(function isModule(subpath) {
            return subpath !== './package.json';
        })
        .map(function nameModule(subpath) {
            return join(name, subpath);
        });
}

function locateOverkillModules(): readonly ImportEntry[] {
    return Object.entries(inPageModules).flatMap(function locateSource([ name, inPageName ]) {
        const source = sourceEntryPoints.get(inPageName);
        return source === undefined ? [] : [ [ name, source ] as const ];
    });
}

async function createDocument(): Promise<string> {
    const packageModules = await Promise.all(externalPackages.map(listPackageModules));
    const externalEntries = [ ...externalModules, ...packageModules.flat() ].map(locateExternalModule);
    const imports = Object.fromEntries([ ...locateOverkillModules(), ...externalEntries ]);
    const importMap = JSON.stringify({ imports });
    return `<!doctype html><title>Tests</title><script type="importmap">${importMap}</script><body></body>`;
}

function isServed(file: string): boolean {
    return servedDirectories.some(function containsFile(directory) {
        return file.startsWith(join(projectRoot, directory) + sep);
    });
}

async function* readModule(url: URL): AsyncGenerator<string> {
    const content = await readFile(join(projectRoot, url.pathname), 'utf8');
    yield extname(url.pathname) === '.ts' ? stripSourceTypes(content, url.href) : content;
}

function sendModule(url: URL, response: ServerResponse): void {
    function reportMissing(): void {
        response.writeHead(404).end();
    }
    if (!isServed(join(projectRoot, url.pathname))) {
        reportMissing();
        return;
    }
    response.setHeader('content-type', 'text/javascript');
    Readable.from(readModule(url)).on('error', reportMissing).pipe(response);
}

export async function createSourceSite(): Promise<Server> {
    const document = await createDocument();
    return createServer(function respond(request, response) {
        const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
        if (url.pathname === '/') {
            response.setHeader('content-type', 'text/html');
            response.end(document);
            return;
        }
        sendModule(url, response);
    });
}
