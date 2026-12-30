import type { ResourceCheckWriter } from '../resource-check-protocol.ts';
import { withResourceChecks } from '../resources/resource-check-registration.ts';
import { createResourceCheckSession, type ResourceCheckSession } from '../resources/resource-checks.ts';
import { defineResource } from '../resources/resources.ts';
import type { WorkId } from '../test-backbone/identity.ts';

type ObservedWorkerOwner = { readonly session: ResourceCheckSession; readonly writer: ResourceCheckWriter; };
export async function createObservedOwner(work: WorkId): Promise<ObservedWorkerOwner> {
    const installed = Promise.withResolvers<ResourceCheckWriter>();
    const resource = withResourceChecks(
        defineResource({
            name: 'worker-owner',
            scope: 'per-run',
            requirements: [],
            acquire() {
                return true;
            },
            dispose: null,
            serializeHandle(handle) {
                return handle;
            },
            deserializeHandle(handle: boolean) {
                return handle;
            }
        }),
        function observe(context) {
            installed.resolve(context.ledger);
            return {
                prepare() {
                    return undefined;
                },
                finalize() {
                    return { kind: 'complete' };
                }
            };
        }
    );
    const session = createResourceCheckSession(resource, true, { kind: 'managed', consumers: [ work ] });
    const controller = new AbortController();
    await session.install(controller.signal);
    return { session, writer: await installed.promise };
}
