import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import { suite, test } from '@overkill-dev/test';

import { createTestEngine } from '../../../test-support/create-test-engine.ts';
import { withRunnerInfrastructure } from '../../../execution-ownership.ts';
import type { TestPlanCase } from '../../../test-backbone/test-plan.ts';
import { createExecutionGlobalErrorObserver } from '../../../engine/execution-global-error-observer.ts';

function guardCase(): TestPlanCase {
    const engine = createTestEngine();
    return engine
        .createTestPlan(engine.createRoot({
            title: 'error ownership',
            annotations: {},
            controls: {},
            children: [ engine.createTestCase({
                title: 'active case',
                annotations: {},
                controls: {},
                definitionLocations: [ { kind: 'unknown' } ],
                body(scope) {
                    scope.assert.true(true);
                    return scope.assert.collect();
                }
            }) ]
        }))
        .cases[0];
}

function rejectInfrastructure(): void {
    process.emit('unhandledRejection', new Error('infrastructure rejection'), Promise.resolve());
}

function runOnNodePlatform(script: string): string {
    const platform = new URL(`../../../platform/install-node-platform${extname(import.meta.url)}`, import.meta.url);
    return `
        import { installNodePlatform } from ${JSON.stringify(platform.href)};
        installNodePlatform();
        ${script}
    `;
}

async function executeOwnershipProbe(script: string, modules: readonly URL[]): Promise<string> {
    return await new Promise<string>(function runProbe(resolve, reject) {
        execFile(process.execPath, [
            '--disable-warning=PERM0004',
            '--input-type=module',
            '--eval',
            runOnNodePlatform(script),
            ...modules.map(function moduleUrl(module) {
                return module.href;
            })
        ], {
            timeout: 30_000
        }, function receiveProbe(error, stdout, stderr) {
            if (error === null) {
                resolve(stdout);
            } else {
                reject(new Error(stderr, { cause: error }));
            }
        });
    });
}

async function copiedObserverProbe(): Promise<string> {
    const extension = extname(import.meta.url);
    const observer = new URL(`../../../engine/execution-global-error-observer${extension}`, import.meta.url);
    const ownership = new URL(`../../../engine/execution-observation${extension}`, import.meta.url);
    const script = `
        const first = await import(process.argv[1]);
        const copiedUrl = new URL(process.argv[1]);
        copiedUrl.search = '?ownership-copy';
        const second = await import(copiedUrl.href);
        const ownership = await import(process.argv[2]);
        const copiedOwnershipUrl = new URL(process.argv[3]);
        copiedOwnershipUrl.search = '?ownership-copy';
        const copiedOwnership = await import(copiedOwnershipUrl.href);
        const observation = ownership.createExecutionObservation();
        const excludesInfrastructure = await observation.run(async () =>
            copiedOwnership.withRunnerInfrastructure(() => !observation.accepts()));
        observation.stop();
        const outer = first.createExecutionGlobalErrorObserver('in-process');
        const inner = second.createExecutionGlobalErrorObserver('in-process');
        let listeners = 0;
        await outer.runBoundary(async () => {
            await inner.runBoundary(async () => {
                listeners = process.listenerCount('unhandledRejection');
                process.emit('unhandledRejection', new Error('copy probe'), Promise.resolve());
            });
            inner.stop();
        });
        const result = {listeners, outerErrors: outer.takeErrors().length, innerErrors: inner.takeErrors().length,
            excludesInfrastructure};
        outer.stop();
        result.remainingListeners = process.listenerCount('unhandledRejection');
        process.stdout.write(JSON.stringify(result));
    `;
    return await executeOwnershipProbe(script, [
        observer,
        ownership,
        new URL(`../../../execution-ownership${extension}`, import.meta.url)
    ]);
}

async function lateHookProbe(): Promise<string> {
    const extension = extname(import.meta.url);
    const observer = new URL(`../../../engine/execution-global-error-observer${extension}`, import.meta.url);
    const fixture = new URL(`../../../test-support/create-test-engine${extension}`, import.meta.url);
    const script = `
        import { AsyncResource } from 'node:async_hooks';
        const {createExecutionGlobalErrorObserver} = await import(process.argv[1]);
        const {createTestEngine} = await import(process.argv[2]);
        const engine = createTestEngine();
        const node = engine.createTestCase({
            title: 'previous case', annotations: {}, controls: {}, definitionLocations: [{kind:'unknown'}],
            body(scope) { scope.assert.true(true); return scope.assert.collect(); }
        });
        const testCase = engine.createTestPlan(engine.createRoot({
            title: 'root', annotations: {}, controls: {}, children: [node]
        })).cases[0];
        const previous = createExecutionGlobalErrorObserver('in-process');
        const late = await previous.runBoundary(async () => previous.runCase(testCase, {index:0}, async () =>
            new AsyncResource('previous invocation')));
        previous.stop();
        const current = createExecutionGlobalErrorObserver('in-process');
        await current.runBoundary(async () => current.runCase(testCase, {index:1}, async () => {
            late.runInAsyncScope(() => {
                process.emit('unhandledRejection', new Error('previous run sentinel'), Promise.resolve());
            });
        }));
        const errors = current.takeErrors();
        const error = errors[0];
        const result = {errorCount:errors.length,subtype:error.subtype,attributedTo:error.attributedTo,
            originAttempt:error.cause.origin.attempt.index,originTitle:error.cause.origin.case.title};
        current.stop();
        late.emitDestroy();
        result.remainingListeners = process.listenerCount('unhandledRejection');
        process.stdout.write(JSON.stringify(result));
    `;
    return await executeOwnershipProbe(script, [ observer, fixture ]);
}

async function unscopedHookProbe(): Promise<string> {
    const observer = new URL(
        `../../../engine/execution-global-error-observer${extname(import.meta.url)}`,
        import.meta.url
    );
    const script = `
        import { AsyncResource } from 'node:async_hooks';
        const { createExecutionGlobalErrorObserver } = await import(process.argv[1]);
        const external = new AsyncResource('unscoped rejection');
        const observer = createExecutionGlobalErrorObserver('in-process');
        await observer.runBoundary(async () => {
            external.runInAsyncScope(() => process.emit('unhandledRejection', 'unscoped rejection', Promise.resolve()));
        });
        const error = observer.takeErrors()[0];
        observer.stop();
        external.emitDestroy();
        process.stdout.write(JSON.stringify({
            subtype: error.subtype, attributedTo: error.attributedTo,
            boundary: error.cause.boundary, phase: error.cause.phase, reason: error.cause.reason,
            remainingListeners: process.listenerCount('unhandledRejection')
        }));
    `;
    return await executeOwnershipProbe(script, [ observer ]);
}

export const testNode = suite('native error ownership', [
    test('attributes unscoped errors to the sole active boundary', async function (scope) {
        scope.assert.equal(
            await unscopedHookProbe(),
            JSON.stringify({
                subtype: 'unhandled-rejection',
                attributedTo: null,
                boundary: 'in-process',
                phase: 'run',
                reason: { message: 'unscoped rejection', name: 'Error', stack: null },
                remainingListeners: 0
            })
        );
        return scope.assert.collect();
    }),
    test('retains closed invocation hook origins without blaming a later attempt', async function (scope) {
        scope.assert.equal(
            await lateHookProbe(),
            JSON.stringify({
                errorCount: 1,
                subtype: 'attribution-drift',
                attributedTo: null,
                originAttempt: 0,
                originTitle: 'previous case',
                remainingListeners: 0
            })
        );
        return scope.assert.collect();
    }),
    test('shares process hooks and attribution between module copies', async function (scope) {
        scope.assert.equal(
            await copiedObserverProbe(),
            JSON.stringify({
                listeners: 1,
                outerErrors: 0,
                innerErrors: 1,
                excludesInfrastructure: true,
                remainingListeners: 0
            })
        );
        return scope.assert.collect();
    }),
    test('keeps infrastructure process failures without case attribution', async function (scope) {
        const observer = createExecutionGlobalErrorObserver('in-process');
        scope.cleanup(function stopGlobalObservation() {
            observer.stop();
        });
        await observer.runBoundary(async function observeBoundary() {
            await observer.runCase(guardCase(), { index: 0 }, async function activeAttempt() {
                withRunnerInfrastructure(rejectInfrastructure);
            });
        });
        scope.assert.partialDeepEqual(observer.takeErrors(), [ {
            subtype: 'unhandled-rejection',
            attributedTo: null,
            attributedToWork: null,
            attributedToAttempt: null
        } ]);
        return scope.assert.collect();
    })
]);
