import { parentPort, workerData } from 'node:worker_threads';
import { once } from 'node:events';
import { z } from 'zod/v4';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { workIdSchema } from '../test-backbone/identity-schema.ts';
import { resourceCheckEndpointSchema } from '../run/resource-check-channel.ts';
import { resourceCheckClient, withWorkerResourceChecks } from '../run/resource-check-client.ts';
import { createObservedOwner } from './resource-check-channel-owner.ts';

installNodePlatform();

const input = z.strictObject({ endpoint: resourceCheckEndpointSchema, work: workIdSchema }).parse(workerData);
const port = parentPort;
if (port === null) {
    throw new Error('Resource check fixture requires a worker.');
}
await withWorkerResourceChecks(input.endpoint, async function observeWorkerOwner() {
    const owner = await createObservedOwner(input.work);
    await resourceCheckClient(input.endpoint).delivery.flush();
    port.postMessage('ready', []);
    const received: readonly unknown[] = await once(port, 'message');
    owner.writer.requestStop({ kind: 'attempt', work: input.work, attempt: { index: 0 } }, 'remote-target', {
        kind: 'check',
        check: {
            kind: 'leaf',
            id: 'remote-check',
            source: 'assert',
            sourceLocations: [ { kind: 'unknown' } ],
            path: [],
            diff: null,
            actual: { kind: 'boolean', value: false },
            expected: { kind: 'boolean', value: true },
            summary: 'Remote owner failed'
        }
    });
    await resourceCheckClient(input.endpoint).delivery.flush();
    port.postMessage(received[0], []);
    await once(port, 'message');
    await owner.session.close(function disposeOwner() {
        return undefined;
    });
});
port.close();
