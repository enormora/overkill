import path from 'node:path';
import { suite, test } from '@overkill-dev/test';
import type { CoverageReportRequest, CoverageReportResult } from './coverage-reporting.ts';
import { createCoverageWorkspace, type CoverageStorage, type CoverageWorkspaceRuntime } from './coverage-workspace.ts';

const store = '/project/state';
const workspace = '/scratch/capture';
const request: CoverageReportRequest = {
    coverageDirectory: `${store}/reports`,
    outputs: [ 'html' ],
    projectRoot: '/project',
    rawDataDirectory: `${store}/raw`,
    sourceScope: { mode: 'loaded', exclude: [], excludedFiles: new Set<string>() }
};
const summary = {
    lines: { covered: 1, total: 1 },
    branches: { covered: 0, total: 0 },
    functions: { covered: 0, total: 0 }
};

type Entry = { readonly kind: 'directory' | 'file' | 'other'; readonly name: string; };
type SourceTree = Readonly<Record<string, readonly Entry[]>>;
type Fixture = {
    readonly runtime: CoverageWorkspaceRuntime;
    readonly writer: CoverageStorage;
    readonly published: ReadonlyMap<string, Uint8Array | string>;
};

function coverageWorkspaceFixture(entries: SourceTree): Fixture {
    const published = new Map<string, Uint8Array | string>();
    return {
        published,
        writer: {
            directory: store,
            async write(file, content) {
                published.set(file, content);
            }
        },
        runtime: {
            async allocateDirectory() {
                return {
                    path: workspace,
                    async remove() {
                        return undefined;
                    }
                };
            },
            async canonicalPath(location) {
                return location;
            },
            async createDirectory() {
                return undefined;
            },
            async listEntries(directory) {
                return (entries[directory] ?? []).map(function stagedEntry(entry) {
                    return {
                        name: entry.name,
                        isDirectory() {
                            return entry.kind === 'directory';
                        },
                        isFile() {
                            return entry.kind === 'file';
                        }
                    };
                });
            },
            async read(file) {
                return Buffer.from(path.basename(file));
            },
            async render(input): Promise<CoverageReportResult> {
                const reports = input.outputs.length === 0 ? [] : [ {
                    format: 'html' as const,
                    path: `${input.coverageDirectory}/html/index.html`
                } ];
                return { reports, summary };
            },
            temporaryRoot() {
                return '/scratch';
            }
        }
    };
}

export const testNode = suite('coverage workspace publication', [
    test('admits nested report files as their original bytes', async function (scope) {
        const fixture = coverageWorkspaceFixture({
            [`${workspace}/report`]: [ { kind: 'directory', name: 'html' } ],
            [`${workspace}/report/html`]: [ { kind: 'file', name: 'index.html' } ]
        });
        const capture = await createCoverageWorkspace(fixture.writer, fixture.runtime);
        const report = await capture.report(request);
        const target = `${store}/reports/html/index.html`;
        scope.assert.deepEqual(
            [ report.reports, Array.from(fixture.published) ],
            [ [ { format: 'html', path: target } ], [ [ target, Buffer.from('index.html') ] ] ]
        );
        return scope.assert.collect();
    }),
    test('keeps scratch data private when rendering no report files', async function (scope) {
        const fixture = coverageWorkspaceFixture({
            [`${workspace}/report`]: [ { kind: 'file', name: 'backend-cache' } ]
        });
        const capture = await createCoverageWorkspace(fixture.writer, fixture.runtime);
        await capture.report({ ...request, outputs: [] });
        scope.assert.equal(fixture.published.size, 0);
        return scope.assert.collect();
    }),
    test('rejects non-file native output before reading it', async function (scope) {
        const fixture = coverageWorkspaceFixture({
            [`${workspace}/raw`]: [ { kind: 'other', name: 'linked.json' } ]
        });
        const capture = await createCoverageWorkspace(fixture.writer, fixture.runtime);
        await scope.assert.rejects(async function publishRaw() {
            await capture.nativeCapture.publish(request.rawDataDirectory);
        }, { message: `Invalid coverage output: ${workspace}/raw/linked.json` });
        return scope.assert.collect();
    }),
    test('rejects a workspace rooted inside the managed store', async function (scope) {
        const fixture = coverageWorkspaceFixture({});
        await scope.assert.rejects(async function allocateWorkspace() {
            await createCoverageWorkspace(fixture.writer, {
                ...fixture.runtime,
                temporaryRoot() {
                    return `${store}/tmp`;
                }
            });
        }, { message: 'The system temporary directory must be outside the project evidence store.' });
        return scope.assert.collect();
    })
]);
