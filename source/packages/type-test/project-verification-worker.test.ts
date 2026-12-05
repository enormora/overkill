import { EventEmitter } from 'node:events';
import { suite, table, test } from '@overkill-dev/test';
import type { FrozenInputs } from './frozen-inputs.ts';
import {
    openProjectVerification,
    openProjectVerificationWith,
    type ProjectVerificationRuntime,
    type ProjectWorker
} from './project-verification-worker.ts';

const emptyInputs: FrozenInputs = {
    files: [],
    directories: [],
    probes: [],
    directoryEntries: [],
    stats: [],
    realPaths: []
};
const files = Array.from({ length: 512 }, function source(_entry, index) {
    const directory = index % 2 === 0 ? 'sources' : 'dependencies';
    return { path: `/project/${directory}/${index}.ts`, value: String(index) };
});
const inputs: FrozenInputs = {
    ...emptyInputs,
    files,
    probes: [ { path: '/project/sources/0.ts', value: true }, { path: '/project/missing.ts', value: false } ]
};
const verified = { kind: 'verified' };
const invalid = { kind: 'invalid', error: new Error('Compiler input changed.') };
const inlineFingerprints = new Map([ [ '/project/inline.ts', 'inline' ] ]);

type WorkerResponse = 'disconnect' | 'init-error' | 'invalid' | 'send-error' | 'start-error' | 'verified' | 'wait';
type VerificationFixture = {
    readonly runtime: ProjectVerificationRuntime;
    readonly assignments: readonly FrozenInputs[];
    readonly closed: readonly WorkerResponse[];
    readonly inlineChecks: readonly FrozenInputs[];
};

function respondToVerification(port: EventEmitter, response: WorkerResponse): void {
    if (response === 'send-error') {
        throw new Error('Worker no longer accepts requests.');
    }
    if (response === 'disconnect') {
        port.emit('exit', 1);
    } else if (response === 'verified' || response === 'invalid') {
        port.emit('message', response === 'verified' ? verified : invalid);
    }
}

type WorkerObservations = {
    readonly recordAssignment: (inputs: Readonly<FrozenInputs>) => void;
    readonly recordTermination: (response: WorkerResponse) => void;
};

function createWorkerPort(
    response: Exclude<WorkerResponse, 'start-error'>,
    observations: WorkerObservations
): ProjectWorker {
    const port = new EventEmitter();
    return Object.assign(port, {
        ref() {
            return undefined;
        },
        unref() {
            return undefined;
        },
        postMessage(message: Readonly<FrozenInputs> | null) {
            if (message === null) {
                respondToVerification(port, response);
                return;
            }
            if (response === 'init-error') {
                throw new Error('Worker already closed.');
            }
            observations.recordAssignment(message);
        },
        async terminate() {
            observations.recordTermination(response);
            return 0;
        }
    });
}

function createVerificationFixture(responses: readonly WorkerResponse[], parallelism: number): VerificationFixture {
    const assignments: FrozenInputs[] = [];
    const closed: WorkerResponse[] = [];
    const inlineChecks: FrozenInputs[] = [];
    const queued = responses.values();
    const observations: WorkerObservations = {
        recordAssignment(observed) {
            assignments.push(observed);
        },
        recordTermination(response) {
            closed.push(response);
        }
    };
    return {
        assignments,
        closed,
        inlineChecks,
        runtime: {
            availableParallelism() {
                return parallelism;
            },
            createVerifier(observed) {
                return function verify(signal) {
                    signal.throwIfAborted();
                    inlineChecks.push(observed);
                    return inlineFingerprints;
                };
            },
            createWorker() {
                const next = queued.next();
                const response = next.done === true ? undefined : next.value;
                if (response === undefined || response === 'start-error') {
                    throw new Error('Worker start failed.');
                }
                return createWorkerPort(response, observations);
            }
        }
    };
}

export const testNode = suite('compiler project verification', [
    test('checks an empty project inline and honors cancellation before a repeat check', async function (scope) {
        const verification = await openProjectVerification(emptyInputs);
        const fingerprints = await verification.verify(scope.signal);
        scope.assert.equal(fingerprints.size, 0);
        const cancelled = AbortSignal.abort(new Error('Project verification cancelled.'));
        await scope.assert.rejects(async function verifyCancelledProject() {
            await verification.verify(cancelled);
        }, { message: 'Project verification cancelled.' });
        await verification.close();
        return scope.assert.collect();
    }),
    test(
        'partitions observed paths by directory and returns fingerprints without repeating checks inline',
        async function (scope) {
            const fixture = createVerificationFixture([ 'verified', 'verified' ], 2);
            const verification = await openProjectVerificationWith(inputs, fixture.runtime);
            const result = await verification.verify(scope.signal);
            await verification.close();
            scope.assert.deepEqual(
                Array.from(result),
                files.map(function fingerprint(file) {
                    return [ file.path, file.value ];
                })
            );
            scope.assert.deepEqual(
                fixture.assignments.map(function partition(shard) {
                    return new Set(shard.files.map(function directory(file) {
                        return file.path.split('/', 3)[2];
                    }));
                }),
                [ new Set([ 'sources' ]), new Set([ 'dependencies' ]) ]
            );
            scope.assert.deepEqual(fixture.closed, [ 'verified', 'verified' ]);
            scope.assert.equal(fixture.inlineChecks.length, 0);
            return scope.assert.collect();
        }
    ),
    table({
        title: 'falls back to verifying the entire project when worker verification is unavailable',
        cases: [
            { title: 'small project', observed: emptyInputs, parallelism: 2, response: 'verified', closed: [] },
            { title: 'one CPU', observed: inputs, parallelism: 1, response: 'verified', closed: [] },
            {
                title: 'worker exits',
                observed: inputs,
                parallelism: 2,
                response: 'disconnect',
                closed: [ 'verified', 'disconnect' ]
            },
            {
                title: 'request cannot be sent',
                observed: inputs,
                parallelism: 2,
                response: 'send-error',
                closed: [ 'verified', 'send-error' ]
            },
            {
                title: 'startup fails',
                observed: inputs,
                parallelism: 2,
                response: 'start-error',
                closed: [ 'verified' ]
            },
            {
                title: 'initialization fails',
                observed: inputs,
                parallelism: 2,
                response: 'init-error',
                closed: [ 'verified', 'init-error' ]
            }
        ] as const,
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { observed, parallelism, response, closed } = scope.parameters;
            const fixture = createVerificationFixture([ 'verified', response ], parallelism);
            const verification = await openProjectVerificationWith(observed, fixture.runtime);
            scope.assert.deepEqual(await verification.verify(scope.signal), inlineFingerprints);
            await verification.close();
            scope.assert.deepEqual<unknown, unknown>(fixture.inlineChecks, [ observed ]);
            scope.assert.deepEqual<unknown, unknown>(fixture.closed, closed);
            return scope.assert.collect();
        }
    }),
    test('propagates a worker finding changed input even when the other worker disconnects', async function (scope) {
        const fixture = createVerificationFixture([ 'disconnect', 'invalid' ], 2);
        const verification = await openProjectVerificationWith(inputs, fixture.runtime);
        await scope.assert.rejects(async function verifyChangedProject() {
            return await verification.verify(scope.signal);
        }, { message: 'Compiler input changed.' });
        await verification.close();
        scope.assert.equal(fixture.inlineChecks.length, 0);
        return scope.assert.collect();
    }),
    test('rejects overlapping checks and allows cancellation of a pending worker request', async function (scope) {
        const fixture = createVerificationFixture([ 'verified', 'wait' ], 2);
        const verification = await openProjectVerificationWith(inputs, fixture.runtime);
        const controller = new AbortController();
        const pending = verification.verify(controller.signal);
        await scope.assert.rejects(async function verifyAgain() {
            return await verification.verify(scope.signal);
        }, { message: 'Project input verification is already in progress.' });
        controller.abort(new Error('Verification cancelled.'));
        await scope.assert.rejects(async function verifyCancelledProject() {
            return await pending;
        }, { message: 'Verification cancelled.' });
        await verification.close();
        return scope.assert.collect();
    })
]);
