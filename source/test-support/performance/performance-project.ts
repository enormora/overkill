import { execFile, type ExecFileOptions } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { defineResource, type ResourceDefinition } from '@overkill-dev/test/resources';
import { writeConsumer, writeStartupConsumer } from '../../benchmarks/consumer-fixture.ts';
import type { PerformanceCase } from '../../benchmarks/performance-cases.ts';

type ExecFileCallback = (error: Error | null) => void;

function spawnCommand(
    file: string,
    args: readonly string[],
    options: ExecFileOptions,
    callback: ExecFileCallback
): void {
    execFile(file, args, options, callback);
}
const executeFile = promisify(spawnCommand);
const projectRoot = fileURLToPath(new URL('../../../target/performance/', import.meta.url));
export const checkoutCli = fileURLToPath(new URL('../../packages/test/overkill.entry-point.ts', import.meta.url));
export const checkoutTestModule = new URL('../../packages/test/test.entry-point.ts', import.meta.url);
export const performanceEnvironment = {
    PATH: [ dirname(process.execPath), '/usr/bin', '/bin' ].join(':'),
    LANG: 'C',
    TZ: 'UTC'
};

export async function removePerformanceDirectory(directory: string): Promise<void> {
    await rm(directory, { recursive: true, force: true });
}

export async function preparePerformanceDirectory(prepare: (directory: string) => Promise<void>): Promise<string> {
    await mkdir(projectRoot, { recursive: true });
    const directory = await mkdtemp(join(projectRoot, 'project-'));
    try {
        await prepare(directory);
        return directory;
    } catch (error: unknown) {
        await removePerformanceDirectory(directory);
        throw error;
    }
}

const commandUsage: ResourceDefinition<'commandUsage', string, Record<PropertyKey, never>> = defineResource({
    name: 'commandUsage',
    scope: 'shared-per-worker',
    requirements: [],
    async acquire() {
        return await preparePerformanceDirectory(async function buildCommandUsage(directory) {
            await executeFile('cc', [
                '-std=c11',
                '-Wall',
                '-pedantic-errors',
                '-O2',
                fileURLToPath(new URL('../../benchmarks/command-usage.c', import.meta.url)),
                '-o',
                join(directory, 'command-usage')
            ], {});
        });
    },
    dispose: removePerformanceDirectory
});

export type PreparedProject = PerformanceCase & { readonly directory: string; readonly launcher: string; };
type WorkloadShape = {
    readonly id: string;
    readonly files: number;
    readonly suitesPerFile: number;
    readonly casesPerSuite: number;
};
type PerformanceProject = ResourceDefinition<
    'performanceProject',
    PreparedProject,
    { readonly commandUsage: typeof commandUsage; },
    PreparedProject,
    Record<PropertyKey, never>,
    WorkloadShape
>;

export function definePerformanceProject(cases: readonly PerformanceCase[]): PerformanceProject {
    return defineResource({
        name: 'performanceProject',
        scope: 'per-case',
        requirements: [],
        dependencies: { commandUsage },
        workload(parameters) {
            const { id, files, suitesPerFile, casesPerSuite } = parameters;
            const spec = cases.find(function (candidate) {
                return candidate.id === id;
            });
            if (
                spec === undefined || files !== spec.files ||
                suitesPerFile !== spec.suitesPerFile || casesPerSuite !== spec.casesPerSuite
            ) {
                throw new Error('Invalid performance workload parameters.');
            }
            return { id: spec.id, files, suitesPerFile, casesPerSuite };
        },
        async acquire({ workload, dependencies }): Promise<PreparedProject> {
            const { parameters } = workload;
            const spec = cases.find(function (candidate) {
                return candidate.id === parameters.id;
            });
            if (spec === undefined) {
                throw new Error('Expected performance workload parameters.');
            }
            const workloadCase = { ...spec, ...parameters };
            const directory = await preparePerformanceDirectory(async function writeProject(path) {
                await writeConsumer(path, workloadCase);
                if (spec.workload === 'straggler') {
                    await executeFile(process.execPath, [ join(path, 'consumer-driver.mjs') ], {
                        cwd: path,
                        env: { ...performanceEnvironment, OVERKILL_PERFORMANCE_PRIME: 'yes' }
                    });
                }
            });
            return { ...workloadCase, directory, launcher: join(dependencies.commandUsage, 'command-usage') };
        },
        async dispose({ directory }) {
            await removePerformanceDirectory(directory);
        }
    });
}

export const startupProject: ResourceDefinition<'startupProject', string, Record<PropertyKey, never>> = defineResource({
    name: 'startupProject',
    scope: 'per-case',
    requirements: [],
    async acquire() {
        return await preparePerformanceDirectory(writeStartupConsumer);
    },
    dispose: removePerformanceDirectory
});
