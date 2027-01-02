import { suite, test } from '@overkill-dev/test';
import { createDeterministicClock } from '@enormora/clock';
import type { EngineCaseBody } from '../../../../test-support/create-test-engine.ts';

import {
    createSuite,
    createTestCase,
    createTestPlanFromTestFiles,
    execute,
    defineReporter,
    type DefinedReporter,
    type ReporterEvent,
    type RunResult,
    type TestNode as SubjectTestNode,
    type TestPlan
} from '../../../../packages/engine/engine.entry-point.ts';

import { createResourceLifecycleRuntimePolicy } from '../../../../run/resource-lifecycle.ts';
import type { RunTimingSpan } from '../../../../engine/run-timings.ts';
import { createResourceLifecycleTiming } from '../../../../run/resource-lifecycle-timing.ts';
import {
    type ResourceDefinition,
    type ResourceScope,
    type ResourceProjectionPayload,
    defineResource,
    withResources,
    withResource
} from '../../../../packages/test/resources.entry-point.ts';

type EmptyResourceDependencies = Readonly<Record<PropertyKey, never>>;
type LifecycleHandle = {
    readonly id: number;
    readonly name: string;
};
type LifecycleResource = ResourceDefinition<
    string,
    LifecycleHandle,
    EmptyResourceDependencies,
    LifecycleHandle
>;
type LifecycleRecord = {
    readonly acquisitions: number;
    readonly disposals: number;
    readonly seenIds: readonly number[];
};
type LifecycleRecords = Readonly<Record<string, LifecycleRecord>>;
type ObservedExecution = {
    readonly resourceTimings: readonly RunTimingSpan[];
    readonly result: RunResult;
};
type LifecycleRecorder = {
    readonly records: () => LifecycleRecords;
    readonly resource: (name: string, resourceScope: ResourceScope) => LifecycleResource;
};

const epoch = new Date(0);
const projectedScopes = [ 'per-file', 'per-run', 'per-suite' ] as const;
type ProjectedResourceScope = typeof projectedScopes[number];

function isProjectedScope(scope: ResourceScope): scope is ProjectedResourceScope {
    return projectedScopes.includes(scope as ProjectedResourceScope);
}

function eventReporter(): DefinedReporter {
    return defineReporter(function createFixtureReporter() {
        return {
            dispose: null,
            kind: 'real-time',
            name: 'fixture-events',
            onEvent(event: ReporterEvent) {
                Object.is(event, event);

                return undefined;
            },
            onFinish: null,
            sinks: []
        };
    });
}

async function executeObservedPlan(testPlan: TestPlan): Promise<ObservedExecution> {
    const resourceTimings: RunTimingSpan[] = [];
    const timing = createResourceLifecycleTiming({
        clock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }),
        processId: 'test-process',
        target: {
            emit(span) {
                resourceTimings.push(span);
            },
            kind: 'local'
        },
        workerId: null
    });
    const result = await execute(testPlan, {
        debug: { mode: 'off' },
        retryPolicy: null,
        execution: { mode: 'serial-in-process' },
        reporters: [ eventReporter() ],
        processUsageTracker: null,
        runFacts: {},
        runtimePolicy: createResourceLifecycleRuntimePolicy(testPlan.cases, timing),
        startedAt: epoch.toISOString()
    });

    return { resourceTimings, result };
}

function scopeRecord(record: LifecycleRecord | undefined): LifecycleRecord {
    if (record === undefined) {
        throw new Error('Expected lifecycle record.');
    }

    return record;
}

function projectedHandle(payload: ResourceProjectionPayload, name: string): LifecycleHandle {
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
        throw new Error(`Invalid projection for ${name}.`);
    }

    return {
        id: Number(Reflect.get(payload, 'id')),
        name: String(Reflect.get(payload, 'name'))
    };
}

function projectedLifecycleResource(
    name: string,
    resourceScope: ProjectedResourceScope,
    acquireRecord: (name: string) => LifecycleHandle,
    disposeRecord: (handle: LifecycleHandle) => void
): LifecycleResource {
    return defineResource({
        name,
        scope: resourceScope,
        requirements: [],
        acquire(): LifecycleHandle {
            return acquireRecord(name);
        },
        deserializeHandle(payload): LifecycleHandle {
            return projectedHandle(payload, name);
        },
        dispose(handle): void {
            disposeRecord(handle);
        },
        serializeHandle(handle) {
            return { id: handle.id, name: handle.name };
        }
    });
}

function localLifecycleResource(
    name: string,
    resourceScope: Exclude<ResourceScope, ProjectedResourceScope>,
    acquireRecord: (name: string) => LifecycleHandle,
    disposeRecord: (handle: LifecycleHandle) => void
): LifecycleResource {
    return defineResource({
        name,
        scope: resourceScope,
        requirements: [],
        acquire(): LifecycleHandle {
            return acquireRecord(name);
        },
        dispose(handle): void {
            disposeRecord(handle);
        }
    });
}

function lifecycleRecords(records: ReadonlyMap<string, LifecycleRecord>): LifecycleRecords {
    return Object.fromEntries(
        Array.from(records, function copyRecord([ key, record ]) {
            return [
                key,
                {
                    acquisitions: record.acquisitions,
                    disposals: record.disposals,
                    seenIds: Array.from(record.seenIds)
                }
            ];
        })
    );
}

function createLifecycleRecorder(): LifecycleRecorder {
    const records = new Map<string, LifecycleRecord>();

    function updateRecord(name: string, replace: (record: LifecycleRecord) => LifecycleRecord): void {
        const record = scopeRecord(records.get(name));
        records.set(name, replace(record));
    }

    function acquireRecord(name: string): LifecycleHandle {
        const record = scopeRecord(records.get(name));
        const nextRecord = {
            ...record,
            acquisitions: record.acquisitions + 1
        };

        records.set(name, nextRecord);

        return { id: nextRecord.acquisitions, name };
    }

    function disposeRecord(handle: LifecycleHandle): void {
        updateRecord(handle.name, function withDisposal(record) {
            return {
                ...record,
                disposals: record.disposals + 1,
                seenIds: [ ...record.seenIds, handle.id ]
            };
        });
    }

    function resource(name: string, resourceScope: ResourceScope): LifecycleResource {
        records.set(name, { acquisitions: 0, disposals: 0, seenIds: [] });

        return isProjectedScope(resourceScope)
            ? projectedLifecycleResource(name, resourceScope, acquireRecord, disposeRecord)
            : localLifecycleResource(name, resourceScope, acquireRecord, disposeRecord);
    }

    return {
        records() {
            return lifecycleRecords(records);
        },
        resource
    };
}

function caseNode(title: string, body: EngineCaseBody): SubjectTestNode {
    return createTestCase({
        definitionLocations: [ { kind: 'unknown' } ],
        title,
        annotations: {},
        controls: {},
        body
    });
}

function fileSuite(firstTitle: string, secondTitle: string, body: EngineCaseBody): SubjectTestNode {
    return createSuite({
        definitionLocations: [ { kind: 'unknown' } ],
        title: 'api',
        annotations: {},
        controls: {},
        children: [
            caseNode(firstTitle, body),
            caseNode(secondTitle, body)
        ]
    });
}

function lifecycleTestPlan(body: EngineCaseBody): TestPlan {
    return createTestPlanFromTestFiles({
        files: [
            {
                file: 'source/first.test.ts',
                testNode: fileSuite('first', 'second', body)
            },
            {
                file: 'source/second.test.ts',
                testNode: fileSuite('third', 'fourth', body)
            }
        ],
        root: {
            annotations: {},
            controls: {},
            title: 'resource scope fixtures'
        }
    });
}

function singleCaseLifecycleTestPlan(body: EngineCaseBody): TestPlan {
    return createTestPlanFromTestFiles({
        files: [
            {
                file: 'source/projection.test.ts',
                testNode: caseNode('uses projection', body)
            }
        ],
        root: {
            annotations: {},
            controls: {},
            title: 'resource projection fixtures'
        }
    });
}

export const testNode = suite('Resource wrapper scopes', [
    test('honor runner-managed lifecycle scopes', async function (scope) {
        const recorder = createLifecycleRecorder();
        const resources = {
            caseResource: recorder.resource('caseResource', 'per-case'),
            fileResource: recorder.resource('fileResource', 'per-file'),
            runResource: recorder.resource('runResource', 'per-run'),
            suiteResource: recorder.resource('suiteResource', 'per-suite'),
            workerResource: recorder.resource('workerResource', 'shared-per-worker')
        };
        const body = withResources(resources, function runWithResources(resourceScope) {
            resourceScope.assert.equal(resourceScope.resources.runResource.name, 'runResource');
            resourceScope.assert.equal(resourceScope.resources.fileResource.name, 'fileResource');
            resourceScope.assert.equal(resourceScope.resources.suiteResource.name, 'suiteResource');
            resourceScope.assert.equal(resourceScope.resources.caseResource.name, 'caseResource');
            resourceScope.assert.equal(resourceScope.resources.workerResource.name, 'workerResource');

            return resourceScope.assert.collect();
        });
        const observed = await executeObservedPlan(lifecycleTestPlan(body));

        scope.assert.deepEqual(
            observed.result.perTest.map(function toVerdict(result) {
                return result.verdict;
            }),
            [ 'pass', 'pass', 'pass', 'pass' ]
        );
        scope.assert.deepEqual(recorder.records(), {
            caseResource: { acquisitions: 4, disposals: 4, seenIds: [ 1, 2, 3, 4 ] },
            fileResource: { acquisitions: 2, disposals: 2, seenIds: [ 1, 2 ] },
            runResource: { acquisitions: 1, disposals: 1, seenIds: [ 1 ] },
            suiteResource: { acquisitions: 2, disposals: 2, seenIds: [ 1, 2 ] },
            workerResource: { acquisitions: 1, disposals: 1, seenIds: [ 1 ] }
        });
        scope.assert.equal(observed.resourceTimings.length, 20);
        scope.assert.deepEqual(
            observed
                .resourceTimings
                .map(function timingIdentity(timing) {
                    return {
                        kind: timing.kind,
                        processId: timing.processId,
                        resource: timing.resource,
                        startOffsetMicroseconds: timing.startOffsetMicroseconds,
                        startTimeUnixMicroseconds: timing.startTimeUnixMicroseconds,
                        status: timing.status,
                        workerId: timing.workerId
                    };
                })
                .filter(function isRunResourceTiming(timing) {
                    return timing.resource?.name === 'runResource';
                }),
            [
                {
                    kind: 'resource.acquire',
                    processId: 'test-process',
                    resource: { name: 'runResource', scope: 'per-run' },
                    startOffsetMicroseconds: null,
                    startTimeUnixMicroseconds: 0,
                    status: 'success',
                    workerId: null
                },
                {
                    kind: 'resource.dispose',
                    processId: 'test-process',
                    resource: { name: 'runResource', scope: 'per-run' },
                    startOffsetMicroseconds: null,
                    startTimeUnixMicroseconds: 0,
                    status: 'success',
                    workerId: null
                }
            ]
        );

        return scope.assert.collect();
    }),
    test('support runner-managed array projections', async function (scope) {
        const projectedResource = defineResource({
            name: 'projected',
            scope: 'per-run',
            requirements: [],
            acquire(): LifecycleHandle {
                return { id: 1, name: 'projected' };
            },
            deserializeHandle(payload): LifecycleHandle {
                if (!Array.isArray(payload)) {
                    throw new TypeError('Expected array projection.');
                }

                return { id: Number(payload[0]), name: String(payload[1]) };
            },
            dispose: null,
            serializeHandle(handle) {
                return [ handle.id, handle.name ];
            }
        });
        const body = withResource(projectedResource, function runWithProjection(resourceScope) {
            resourceScope.assert.deepEqual(resourceScope.resources.projected, { id: 1, name: 'projected' });

            return resourceScope.assert.collect();
        });
        const observed = await executeObservedPlan(singleCaseLifecycleTestPlan(body));

        scope.assert.deepEqual(
            observed.result.perTest.map(function toVerdict(result) {
                return result.verdict;
            }),
            [ 'pass' ]
        );

        return scope.assert.collect();
    }),
    test('reject invalid runner-managed projections', async function (scope) {
        const projectedResource = defineResource({
            name: 'projected',
            scope: 'per-run',
            requirements: [],
            acquire(): LifecycleHandle {
                return { id: 1, name: 'projected' };
            },
            deserializeHandle(): LifecycleHandle {
                throw new Error('Invalid projection should not deserialize.');
            },
            dispose: null,
            serializeHandle() {
                return Number.NaN;
            }
        });
        const body = withResource(projectedResource, function runWithProjection(resourceScope) {
            return resourceScope.assert.collect();
        });
        const observed = await executeObservedPlan(singleCaseLifecycleTestPlan(body));

        scope.assert.deepEqual(
            observed.result.perTest.map(function toVerdict(result) {
                return result.verdict;
            }),
            [ 'inconclusive' ]
        );
        const reason = 'Portable inputs require lossless, acyclic JSON: Attachments require finite JSON values.';
        scope.assert.equal(
            observed.result.runnerErrors[0]?.message,
            `Resource "projected" returned a non-JSON projection payload: ${reason}`
        );

        return scope.assert.collect();
    })
]);
