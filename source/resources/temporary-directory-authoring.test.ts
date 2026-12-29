import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { defineHarness, doubleUsage, suite, table, test, testDouble } from '@overkill-dev/test';
import { resourceAttachments } from '../attachments/attachment-context.ts';
import { workloadParameterIdentity, type WorkloadParameters } from '../test-backbone/workload-input.ts';
import { createResourcesModule } from './resources.ts';
import type { TemporaryDirectoryStorage } from './temporary-directory-resource.ts';

const directoryAuthoring = defineHarness({}, function directoryFixture() {
    const create = testDouble<TemporaryDirectoryStorage['createTemporaryDirectory']>({
        answer({ arguments: args }) {
            return `/virtual/${args[0]}`;
        }
    });
    const remove = testDouble<TemporaryDirectoryStorage['removeDirectory']>({
        answer() {
            return undefined;
        }
    });
    const write = testDouble<TemporaryDirectoryStorage['writeFiles']>({
        answer() {
            return undefined;
        }
    });
    const authoring = createResourcesModule({
        createTemporaryDirectory: create,
        removeDirectory: remove,
        writeFiles: write
    });
    return { authoring, resource: authoring.createTemporaryDirectoryResource('scratch'), create, remove, write };
});
type DirectoryFixture = ReturnType<typeof directoryAuthoring.create>;
const directoryDescriptor = defineCompositeAssertion({
    name: 'inert frozen directory descriptor',
    assert(check, resource: DirectoryFixture['resource']) {
        const symbols = Object.getOwnPropertySymbols(resource);
        const brand = symbols[0];
        if (brand === undefined) {
            return check.defined(brand);
        }
        return check.group([
            check.deepEqual(resource.dependencies, {}),
            check.equal(resource.name, 'scratch'),
            check.equal(resource.scope, 'per-case'),
            check.deepEqual(resource.requirements, []),
            check.true(Object.isFrozen(resource)),
            check.equal(typeof resource, 'object'),
            check.equal(symbols.length, 1),
            check.equal(Reflect.get(resource, brand), true)
        ]);
    }
});

type SizeParameters = { readonly size: number; };

function parseSize(parameters: WorkloadParameters): SizeParameters {
    if (typeof parameters.size !== 'number') {
        throw new TypeError('Expected a size.');
    }
    return { size: parameters.size };
}

type DirectoryObservation = { readonly frozen: boolean; readonly path: string; };
async function openAndRemoveDirectory(fixture: DirectoryFixture): Promise<DirectoryObservation> {
    const controller = new AbortController();
    const context = {
        workload: null,
        attachments: resourceAttachments('test'),
        dependencies: {},
        scenarios: {},
        signal: controller.signal
    };
    const handle = await fixture.resource.acquire(context);
    if (fixture.resource.dispose === null) {
        throw new Error('Expected temporary directory disposal.');
    }
    const observation = { frozen: Object.isFrozen(handle), path: handle.path };
    await fixture.resource.dispose(handle, context);
    return observation;
}

export const testNode = suite('Temporary directory resource authoring', [
    test('returns an inert frozen descriptor', function (scope) {
        const fixture = directoryAuthoring.create();
        scope.assert(directoryDescriptor, fixture.resource);
        scope.assert(doubleUsage.notCalled, fixture.create);
        return scope.assert.collect();
    }),
    test('creates a frozen handle and removes its directory on disposal', async function (scope) {
        const fixture = directoryAuthoring.create();
        const observed = await openAndRemoveDirectory(fixture);
        scope.assert.true(observed.frozen);
        scope.assert.equal(observed.path, '/virtual/scratch');
        scope.assert(doubleUsage.calledOnceWith, fixture.create, [ 'scratch', null ]);
        scope.assert(doubleUsage.calledOnceWith, fixture.remove, [ '/virtual/scratch' ]);
        return scope.assert.collect();
    }),
    test('rejects cancelled acquisition before creating a directory', async function (scope) {
        const fixture = directoryAuthoring.create();
        const controller = new AbortController();
        controller.abort();
        await scope.assert.rejects(async function acquireAfterAbort() {
            await fixture.resource.acquire({
                workload: null,
                attachments: resourceAttachments('test'),
                dependencies: {},
                scenarios: {},
                signal: controller.signal
            });
        }, { name: 'AbortError' });
        scope.assert(doubleUsage.notCalled, fixture.create);
        return scope.assert.collect();
    }),
    test('writes the files into a directory below the chosen parent', async function (scope) {
        const { authoring, create, write } = directoryAuthoring.create();
        const files = { 'package.json': '{}' };
        const resource = authoring.createTemporaryDirectoryResource('project', { files, parentDirectory: '/parent' });
        await resource.acquire({
            workload: null,
            attachments: resourceAttachments('test'),
            dependencies: {},
            scenarios: {},
            signal: scope.signal
        });
        scope.assert(doubleUsage.calledOnceWith, create, [ 'project', '/parent' ]);
        scope.assert(doubleUsage.calledOnceWith, write, [ '/virtual/project', files ]);
        return scope.assert.collect();
    }),
    test('derives the files from the parsed workload parameters', async function (scope) {
        const { authoring, write } = directoryAuthoring.create();
        const resource = authoring.createTemporaryDirectoryResource('project', {
            workload: parseSize,
            files(workload) {
                return { 'size.txt': String(workload.parameters.size) };
            }
        });
        const parameters = { size: 5 };
        await resource.acquire({
            workload: { id: { name: 'small', params: workloadParameterIdentity(parameters) }, parameters },
            attachments: resourceAttachments('test'),
            dependencies: {},
            scenarios: {},
            signal: scope.signal
        });
        scope.assert(doubleUsage.calledOnceWith, write, [ '/virtual/project', { 'size.txt': '5' } ]);
        return scope.assert.collect();
    }),
    test('reports both failures when an unfinished directory cannot be removed', async function (scope) {
        const failures = { write: new Error('write failed'), removal: new Error('removal failed') };
        const authoring = createResourcesModule({
            createTemporaryDirectory() {
                return '/virtual/project';
            },
            removeDirectory() {
                throw failures.removal;
            },
            writeFiles() {
                throw failures.write;
            }
        });
        const resource = authoring.createTemporaryDirectoryResource('project');
        await scope.assert.rejects(async function acquireDirectoryWithFailingStorage() {
            await resource.acquire({
                workload: null,
                attachments: resourceAttachments('test'),
                dependencies: {},
                scenarios: {},
                signal: scope.signal
            });
        }, { type: AggregateError, errors: [ failures.write, failures.removal ] });
        return scope.assert.collect();
    }),
    table({
        title: 'rejects file paths outside the directory',
        cases: [
            { path: '' },
            { path: '/etc/hosts' },
            { path: 'source/../../escape' },
            { path: './index.js' },
            { path: String.raw`..\escape` }
        ],
        test(scope) {
            const { authoring } = directoryAuthoring.create();
            const files = { [scope.parameters.path]: '' };
            scope.assert.throws(function defineEscapingFile() {
                authoring.createTemporaryDirectoryResource('project', { files });
            }, {
                name: 'TypeError',
                message:
                    `Temporary directory files require relative paths with forward slashes: "${scope.parameters.path}".`
            });
            return scope.assert.collect();
        }
    })
]);
