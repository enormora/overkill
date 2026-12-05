import { suite, table, test } from '@overkill-dev/test';
import { restoreCachedCompilerProjectUsing, type CachedProjectRuntime } from './cached-compiler-project.ts';
import type { CompilerAnalysis } from './compiler-analysis-store.ts';

const compiler = { version: '7.1.0-beta', packageUrl: 'file:///compiler', files: [], resolutions: [] };
const analysis: CompilerAnalysis = {
    compiler,
    project: {
        projectConfigPath: '/project/tsconfig.json',
        projectFingerprint: 'config',
        inputs: { files: [], directories: [], probes: [], directoryEntries: [], stats: [], realPaths: [] },
        sources: []
    },
    key: 'cached',
    work: [],
    preparation: {},
    collection: {},
    execution: {}
};

type Scenario = 'compiler missing' | 'different compiler' | 'same compiler' | 'source changed';
type CachedProjectFixture = {
    readonly runtime: CachedProjectRuntime;
    readonly activity: readonly string[];
};

function createFixture(scenario: Scenario): CachedProjectFixture {
    const activity: string[] = [];
    return {
        activity,
        runtime: {
            async open() {
                return {
                    async verify() {
                        return new Map();
                    },
                    close() {
                        activity.push('closed');
                    }
                };
            },
            async resolve() {
                if (scenario === 'compiler missing') {
                    throw new Error('Compiler missing.');
                }
                return scenario === 'different compiler' ? { ...compiler, packageUrl: 'file:///other' } : compiler;
            },
            async verify() {
                if (scenario === 'source changed') {
                    throw new Error('Source changed.');
                }
                activity.push('verified');
            }
        }
    };
}

export const testNode = suite('cached compiler project ownership', [
    table({
        title: 'releases verification when restoring the cached compiler fails',
        cases: [
            { scenario: 'compiler missing', error: 'Compiler missing.', events: [ 'verified', 'closed' ] },
            { scenario: 'source changed', error: 'Source changed.', events: [ 'closed' ] }
        ] as const,
        caseTitle({ scenario }) {
            return scenario;
        },
        async test(scope) {
            const { scenario, error, events } = scope.parameters;
            const { activity, runtime } = createFixture(scenario);
            await scope.assert.rejects(async function restore() {
                await restoreCachedCompilerProjectUsing({
                    analysis,
                    compilerSelection: { kind: 'local' },
                    projectRoot: '/project',
                    signal: scope.signal
                }, runtime);
            }, { message: error });
            scope.assert.deepEqual<unknown, unknown>(activity, events);
            return scope.assert.collect();
        }
    }),
    test('releases verification if the resolved compiler differs from the cached compiler', async function (scope) {
        const { activity, runtime } = createFixture('different compiler');
        const restored = await restoreCachedCompilerProjectUsing({
            analysis,
            compilerSelection: { kind: 'local' },
            projectRoot: '/project',
            signal: scope.signal
        }, runtime);
        scope.assert.null(restored);
        scope.assert.deepEqual(activity, [ 'verified', 'closed' ]);
        return scope.assert.collect();
    }),
    test('keeps verification open until the restored project is closed', async function (scope) {
        const { activity, runtime } = createFixture('same compiler');
        const restored = await restoreCachedCompilerProjectUsing({
            analysis,
            compilerSelection: { kind: 'local' },
            projectRoot: '/project',
            signal: scope.signal
        }, runtime);
        scope.assert.deepEqual<unknown, unknown>(restored?.compiler, compiler);
        scope.assert.deepEqual(activity, [ 'verified' ]);
        await restored?.close();
        await restored?.close();
        scope.assert.deepEqual(activity, [ 'verified', 'closed' ]);
        return scope.assert.collect();
    })
]);
