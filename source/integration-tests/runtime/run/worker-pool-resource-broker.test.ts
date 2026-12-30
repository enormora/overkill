import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';
import { test, type TestScope } from '@overkill-dev/test';

import { runCaseBodyWithCancellation } from '../../../test-backbone/case-policy.ts';
import {
    resourceCheckClient,
    withWorkerResourceChecks,
    type ResourceCheckClient
} from '../../../run/resource-check-client.ts';
import { createResourceLifecycleRuntimePolicy } from '../../../run/resource-lifecycle.ts';
import type { TestPlanCase, TestRuntimePolicy } from '../../../run/run-engine-primitives.ts';
import { createWorkerResourceAttemptPolicy } from '../../../run/worker-resource-attempt-policy.ts';
import { workerTaskRuntime } from '../../../test-support/worker-task-runtime.ts';

type BrokerEndpoint = Parameters<typeof resourceCheckClient>[0];
type SilentBroker = {
    readonly client: ResourceCheckClient;
    readonly endpoint: BrokerEndpoint;
    readonly socket: Socket;
};

async function listenForResourceChecks(server: Server): Promise<BrokerEndpoint> {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') {
        throw new Error('Expected the resource broker to listen on TCP.');
    }
    return { port: address.port, token: randomUUID() };
}

async function openSilentBroker(cleanup: TestScope['cleanup']): Promise<SilentBroker> {
    const accepted = Promise.withResolvers<Socket>();
    const server = createServer(function accept(socket) {
        accepted.resolve(socket);
    });
    const endpoint = await listenForResourceChecks(server);
    const client = resourceCheckClient(endpoint);
    const socket = await accepted.promise;
    cleanup(async function closeBroker() {
        socket.destroy();
        client.socket.destroy();
        await new Promise<void>(function waitForClose(resolve) {
            server.close(function closed() {
                resolve();
            });
        });
    });
    return { client, endpoint, socket };
}

async function prepareResourceFreeAttempt(endpoint: BrokerEndpoint): Promise<{
    readonly policy: TestRuntimePolicy;
    readonly testCase: TestPlanCase;
}> {
    const fixture = workerTaskRuntime(null, null);
    const { testPlan } = await fixture.runtime.collect(fixture.task.command);
    const task = { ...fixture.task, lifecycle: { endpoint, token: endpoint.token } };
    const managed = createResourceLifecycleRuntimePolicy(testPlan.cases, null);
    return {
        policy: createWorkerResourceAttemptPolicy(managed, task, function rejectUnexpectedOwnerLookup() {
            throw new Error('Resource-free attempts have no local resource owner.');
        }),
        testCase: testPlan.cases[0]
    };
}

export const testNode = test('resource-free cases survive a silent and disconnected broker', async function (scope) {
    const { client, endpoint, socket } = await openSilentBroker(scope.cleanup);
    const { policy, testCase } = await prepareResourceFreeAttempt(endpoint);
    const attempt = { index: 0 };
    const controller = new AbortController();
    const result = await withWorkerResourceChecks(endpoint, async function executeWithoutResourceOwner() {
        return await policy.runAttempt(testCase, attempt, async function runWithoutBroker() {
            return await runCaseBodyWithCancellation(testCase, { attempt, controller }, async function runCase() {
                const closed = once(client.socket, 'close');
                socket.destroy();
                await closed;
                return 'executed';
            });
        });
    });
    scope.assert.equal(result, 'executed');
    scope.assert.false(controller.signal.aborted);
    return scope.assert.collect();
});
