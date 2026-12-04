import { type TestScope, suite, test } from '@overkill-dev/test';

import { childRoleArgument, supervisedChildRole } from './child-process-roles.ts';
import {
    createStoredRunValue,
    createSupervisedRunState,
    type StoredRunValue,
    type SupervisedRunState
} from './supervised-run-state.ts';
import {
    createSupervisedChildProcessStarter,
    observeSupervisedChildOutput,
    runSupervisedChildProcessEntryPoint,
    type SupervisedChildProcess,
    type SupervisedChildProcessStarter,
    type SupervisedChildProcessStarterDependencies
} from './supervised-child-process.ts';

type ForkCall = {
    readonly childArguments: readonly string[];
    readonly modulePath: string;
    readonly options: Parameters<SupervisedChildProcessStarterDependencies['fork']>[2];
};

type OutputRecord = {
    readonly emit: (text: string) => void;
    readonly output: NonNullable<SupervisedChildProcess['stderr']>;
};

type StarterFixture = {
    readonly child: SupervisedChildProcess;
    readonly forkCalls: () => readonly ForkCall[];
    readonly startSupervisedChild: SupervisedChildProcessStarter;
};

function createOutputRecord(): OutputRecord {
    let listener: (chunk: Uint8Array) => void = function ignoreOutput() {
        return undefined;
    };

    return {
        emit(text) {
            listener(Buffer.from(text));
        },
        output: {
            on(_event, nextListener) {
                listener = nextListener;

                return undefined;
            }
        }
    };
}

function createChildProcess(
    stdout: SupervisedChildProcess['stdout'],
    stderr: SupervisedChildProcess['stderr'],
    launchEnvironmentKeys: SupervisedChildProcess['launchEnvironmentKeys']
): SupervisedChildProcess {
    return {
        closeTransport() {
            return undefined;
        },
        exitCode: null,
        launchEnvironmentKeys,
        kill() {
            return true;
        },
        on() {
            return undefined;
        },
        pid: 123,
        send() {
            return undefined;
        },
        signalCode: null,
        stderr,
        stdout
    };
}

function createStarterFixture(typeScriptProbe: string | null): StarterFixture {
    const child = createChildProcess(null, null, null);
    const forkCalls: ForkCall[] = [];
    const realpaths = new Map([
        [ '/project/sub', '/real/project/sub' ],
        [ '/project/node_modules', '/real/project/node_modules' ],
        [ '/package/root', '/real/package/root' ],
        [ '/package/root/node_modules', '/real/package/root/node_modules' ],
        [ '/node_modules', '/real/shared/node_modules' ]
    ]);

    return {
        child,
        forkCalls() {
            return forkCalls;
        },
        startSupervisedChild: createSupervisedChildProcessStarter({
            childPackageRoot: '/package/root',
            childProcessEntryPoint: '/package/root/source/run/child-process.entry-point.ts',
            fork(modulePath, childArguments, options) {
                forkCalls.push({ childArguments, modulePath, options });

                return child;
            },
            async resolveTypeScriptBootstrapRead() {
                return typeScriptProbe;
            },
            async realpath(path) {
                const realpath = realpaths.get(path);

                if (realpath === undefined) {
                    throw new Error(`Missing realpath fixture: ${path}`);
                }

                return realpath;
            }
        })
    };
}

type RestrictedOutputObservation = {
    readonly stdout: OutputRecord;
    readonly stderr: OutputRecord;
    readonly state: SupervisedRunState;
    readonly terminalFailure: StoredRunValue<boolean>;
};

function observeRestrictedOutput(
    launchEnvironmentKeys: SupervisedChildProcess['launchEnvironmentKeys'],
    isCollecting: () => boolean
): RestrictedOutputObservation {
    const stdout = createOutputRecord();
    const stderr = createOutputRecord();
    const state = createSupervisedRunState('first-failure-and-final');
    const terminalFailure = createStoredRunValue(false);
    observeSupervisedChildOutput({
        capabilityRestrictions: { mode: 'enabled' },
        capture: 'buffered',
        child: createChildProcess(stdout.output, stderr.output, launchEnvironmentKeys),
        isCollecting,
        dependencies: {
            liveOutput: {
                stderr: {
                    write() {
                        return undefined;
                    }
                },
                stdout: {
                    write() {
                        return undefined;
                    }
                }
            },
            wallClock: { currentMonotonicMicroseconds: 123_000n }
        },
        state,
        terminalFailure
    });
    return { stdout, stderr, state, terminalFailure };
}

function emitRestrictedOutput(stdout: OutputRecord, stderr: OutputRecord): void {
    stdout.emit('');
    stderr.emit('');
    stdout.emit('raw stdout');
    stderr.emit(
        [
            '[--trace-env] set "API_KEY"',
            '----- JavaScript stack trace -----',
            '',
            '1: frame',
            '[--trace-env] delete "TOKEN"',
            '[--trace-env] set "NODE_V8_COVERAGE"',
            '[--trace-env] get "API_KEY"',
            'raw stderr',
            ''
        ]
            .join('\n')
    );
}

export const testNode = suite('Supervised child processes', [
    test('sanitizes the microtest child environment', async function (scope: TestScope) {
        const fixture = createStarterFixture(null);
        const child = await fixture.startSupervisedChild({
            capabilityRestrictions: { mode: 'disabled' },
            coverage: null,
            cwd: '/project/sub',
            environmentVariables: {
                KEEP: 'yes',
                NODE_CHANNEL_FD: '1',
                NODE_CONFIG: 'config',
                NODE_OPTIONS: '--inspect',
                NODE_UNIQUE_ID: '2',
                NODE_V8_COVERAGE: '/coverage',
                OMIT: undefined
            },
            testFamily: 'microtest'
        });
        const [ forkCall ] = fixture.forkCalls();

        scope.assert.equal(Object.is(child, fixture.child), true);
        scope.require.defined(forkCall);
        scope.assert.equal(
            forkCall.modulePath,
            '/package/root/source/run/child-process.entry-point.ts'
        );
        scope.assert.deepEqual(forkCall.childArguments, [ childRoleArgument(supervisedChildRole) ]);
        scope.assert.deepEqual(forkCall.options, {
            cwd: '/project/sub',
            env: {
                KEEP: 'yes',
                NODE_V8_COVERAGE: '/coverage'
            },
            execArgv: [],
            stdio: [ 'ignore', 'pipe', 'pipe', 'ipc' ]
        });

        return scope.assert.collect();
    }),
    test('preserves the integration child environment', async function (scope: TestScope) {
        const fixture = createStarterFixture(null);

        await fixture.startSupervisedChild({
            capabilityRestrictions: { mode: 'disabled' },
            coverage: null,
            cwd: '/project/sub',
            environmentVariables: {
                KEEP: 'yes',
                NODE_CHANNEL_FD: '1',
                NODE_CONFIG: 'config',
                NODE_OPTIONS: '--inspect',
                NODE_UNIQUE_ID: '2',
                NODE_V8_COVERAGE: '/coverage',
                OMIT: undefined
            },
            testFamily: 'integration'
        });

        const [ forkCall ] = fixture.forkCalls();
        scope.require.defined(forkCall);
        scope.assert.deepEqual(forkCall.options.env, {
            KEEP: 'yes',
            NODE_CHANNEL_FD: '1',
            NODE_CONFIG: 'config',
            NODE_OPTIONS: '--inspect',
            NODE_UNIQUE_ID: '2',
            NODE_V8_COVERAGE: '/coverage'
        });

        return scope.assert.collect();
    }),
    test(
        'allows canonical read roots and the exact bootstrap probe',
        async function (scope: TestScope) {
            const fixture = createStarterFixture('/PROJECT/NODE_MODULES/TYPESCRIPT/LIB/TYPESCRIPT.JS');

            await fixture.startSupervisedChild({
                capabilityRestrictions: { mode: 'enabled' },
                coverage: null,
                cwd: '/project/sub',
                environmentVariables: {},
                testFamily: 'microtest'
            });

            const [ forkCall ] = fixture.forkCalls();
            scope.require.defined(forkCall);
            scope.assert.deepEqual(forkCall.options.execArgv, [
                '--permission',
                '--trace-env',
                '--trace-env-js-stack',
                '--allow-fs-read=/project/sub',
                '--allow-fs-read=/package/root',
                '--allow-fs-read=/node_modules',
                '--allow-fs-read=/real/project/sub',
                '--allow-fs-read=/real/package/root',
                '--allow-fs-read=/project/node_modules',
                '--allow-fs-read=/real/shared/node_modules',
                '--allow-fs-read=/real/project/node_modules',
                '--allow-fs-read=/package/root/node_modules',
                '--allow-fs-read=/real/package/root/node_modules',
                '--allow-fs-read=/PROJECT/NODE_MODULES/TYPESCRIPT/LIB/TYPESCRIPT.JS'
            ]);

            return scope.assert.collect();
        }
    ),
    test(
        'grants native coverage access when restrictions are enabled',
        async function (scope: TestScope) {
            const fixture = createStarterFixture(null);

            await fixture.startSupervisedChild({
                capabilityRestrictions: { mode: 'enabled' },
                coverage: {
                    environment: {
                        NODE_DISABLE_COMPILE_CACHE: '1',
                        NODE_V8_COVERAGE: '/coverage/raw'
                    },
                    writablePath: '/coverage/raw/*'
                },
                cwd: '/project/sub',
                environmentVariables: { NODE_V8_COVERAGE: '/ambient' },
                testFamily: 'microtest'
            });

            const [ forkCall ] = fixture.forkCalls();
            scope.require.defined(forkCall);
            scope.assert.deepEqual(forkCall.options.env, {
                NODE_DISABLE_COMPILE_CACHE: '1',
                NODE_V8_COVERAGE: '/coverage/raw'
            });
            scope.assert.deepEqual(forkCall.options.execArgv.slice(0, 6), [
                '--permission',
                '--trace-env',
                '--trace-env-js-stack',
                '--allow-inspector',
                '--disable-warning=PERM0004',
                '--allow-fs-write=/coverage/raw/*'
            ]);

            return scope.assert.collect();
        }
    ),
    test(
        'runSupervisedChildProcessEntryPoint() loads only supervised child invocations',
        async function (scope) {
            let loadCount = 0;
            const loadSupervisedChild = async function loadSupervisedChild(): Promise<void> {
                loadCount += 1;
            };

            await runSupervisedChildProcessEntryPoint([ 'plain' ], loadSupervisedChild);
            await runSupervisedChildProcessEntryPoint([
                'plain',
                childRoleArgument(supervisedChildRole)
            ], loadSupervisedChild);

            scope.assert.equal(loadCount, 1);

            return scope.assert.collect();
        }
    ),
    test('keeps environment trace frames separate from interleaved warnings', function (scope) {
        const { stderr, state, terminalFailure } = observeRestrictedOutput(null, function () {
            return true;
        });
        for (
            const chunk of [
                '[--trace-env] get "EXAMPLE"\n',
                'Runtime warning.\n',
                '----- JavaScript stack trace -----\n1: readEnvironment (runtime.js:1:1)\n'
            ]
        ) {
            stderr.emit(chunk);
        }
        scope.assert.true(terminalFailure.read());
        scope.assert.deepEqual(
            state.runnerErrors().map(function (error) {
                return error.message;
            }),
            [
                'Runtime policy violation: supervised child wrote to stderr.'
            ]
        );
        return scope.assert.collect();
    }),
    test(
        'observeSupervisedChildOutput() reports restricted raw and environment output',
        function (scope) {
            const { stdout, stderr, state, terminalFailure } = observeRestrictedOutput(null, function () {
                return true;
            });
            emitRestrictedOutput(stdout, stderr);

            scope.assert.equal(terminalFailure.read(), true);
            scope.assert.deepEqual(
                state.runnerErrors().map(function toMessage(error) {
                    return error.message;
                }),
                [
                    'Runtime policy violation: supervised child wrote to stdout.',
                    'Runtime policy violation: process.env value was set: API_KEY.',
                    'Runtime policy violation: process.env value was deleted: TOKEN.',
                    'Runtime policy violation: supervised child wrote to stderr.'
                ]
            );

            return scope.assert.collect();
        }
    ),
    test('accepts proven no-op deletions only before execution', function (scope) {
        let collecting = true;
        const { stderr, state, terminalFailure } = observeRestrictedOutput([], function () {
            return collecting;
        });

        stderr.emit('[--trace-env] delete "NEVER_SET"\n----- JavaScript stack trace -----\n1: frame\n');
        scope.assert.false(terminalFailure.read());
        scope.assert.deepEqual(state.runnerErrors(), []);

        collecting = false;
        stderr.emit('[--trace-env] delete "NEVER_SET"\n');
        scope.assert.true(terminalFailure.read());
        scope.assert.deepEqual(
            state.runnerErrors().map(function (error) {
                return error.message;
            }),
            [ 'Runtime policy violation: process.env value was deleted: NEVER_SET.' ]
        );
        return scope.assert.collect();
    }),
    test('reports deletion of launched or previously assigned keys during collection', function (scope) {
        const { stderr, state, terminalFailure } = observeRestrictedOutput([ 'LAUNCHED' ], function () {
            return true;
        });

        stderr.emit([
            '[--trace-env] delete "LAUNCHED"',
            '[--trace-env] set "WRITTEN"',
            '[--trace-env] delete "UNRELATED"',
            '[--trace-env] delete "WRITTEN"',
            ''
        ]
            .join('\n'));

        scope.assert.true(terminalFailure.read());
        scope.assert.deepEqual(
            state.runnerErrors().map(function (error) {
                return error.message;
            }),
            [
                'Runtime policy violation: process.env value was deleted: LAUNCHED.',
                'Runtime policy violation: process.env value was set: WRITTEN.',
                'Runtime policy violation: process.env value was deleted: WRITTEN.'
            ]
        );
        return scope.assert.collect();
    })
]);
