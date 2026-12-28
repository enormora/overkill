import {
    type HttpTranscript,
    captureErrorHttpTranscript,
    emptyTranscriptView
} from '../packages/simulation/transcript.entry-point.ts';
import {
    currentHttpEvidenceBodyBytes,
    observeHttpFailureArtifacts,
    type HttpFailureCapture
} from './local-http-failure-capture.ts';
import type { ResourceDependencies, ResourceScope } from './resources.ts';
import type {
    LocalServiceConsumerHandle,
    LocalServiceCreationContext,
    LocalServiceDisposalContext,
    LocalServiceAddress
} from './local-service-resource.ts';
import { observeLocalHttpServer, type LocalHttpTranscriptObserver } from './local-http-transcript-observer.ts';
import {
    localHttpServiceFactory,
    withTranscript,
    type CreateLocalHttpServiceResource,
    type LocalHttpDefinition,
    type LocalHttpResourceHandle,
    type LocalHttpServer,
    type LocalHttpServiceHandle,
    type LocalHttpServiceResourceInput,
    type LocalHttpTranscriptPolicy
} from './local-http-service-descriptor.ts';

function serverEndpoint(server: Pick<LocalHttpServer, 'address'>, host: string): LocalServiceAddress {
    const address = server.address();

    if (typeof address !== 'object' || address === null) {
        throw new TypeError('Local HTTP service did not expose a TCP address.');
    }

    return Object.freeze({
        host,
        port: address.port
    });
}

async function listen(server: LocalHttpServer, address: LocalServiceAddress): Promise<void> {
    await new Promise<void>(function startListening(resolve, reject) {
        const listener = {
            reject(error: Error): void {
                server.off('listening', listener.resolve);
                reject(error);
            },
            resolve(): void {
                server.off('error', listener.reject);
                resolve();
            }
        };

        server.once('error', listener.reject);
        server.once('listening', listener.resolve);
        server.listen(address.port, address.host);
    });
}

async function closeServer(server: LocalHttpServer): Promise<void> {
    if (!server.listening) {
        return;
    }

    await new Promise<void>(function close(resolve, reject) {
        server.close(function finish(error) {
            if (error === undefined) {
                resolve();
            } else {
                reject(error);
            }
        });
    });
}

function localHttpServiceHandle(
    endpoint: LocalServiceAddress,
    transcript: HttpTranscript<unknown>
): LocalHttpServiceHandle {
    return Object.freeze({
        endpoint,
        baseUrl: `http://${endpoint.host}:${endpoint.port}`,
        transcript
    });
}

function customTranscript(policy: LocalHttpTranscriptPolicy, server: LocalHttpServer): HttpTranscript<unknown> {
    if (policy.kind === 'disabled') {
        return emptyTranscriptView();
    }

    try {
        return policy.transcript(server);
    } catch (error: unknown) {
        return captureErrorHttpTranscript(error);
    }
}

type ServiceTranscript = {
    readonly view: HttpTranscript<unknown>;
    readonly observer: LocalHttpTranscriptObserver | null;
};

type CreateServiceTranscript = (
    server: LocalHttpServer,
    baseUrl: string,
    scope: ResourceScope
) => ServiceTranscript;

function prepareServiceTranscript(policy: LocalHttpTranscriptPolicy | null): CreateServiceTranscript {
    if (policy === null) {
        return function createObservedTranscript(server, baseUrl, scope) {
            const observer = observeLocalHttpServer(
                server,
                baseUrl,
                scope === 'per-case' ? 'attempt' : 'lifetime',
                currentHttpEvidenceBodyBytes()
            );
            return { view: observer.transcript, observer };
        };
    }
    return function createCustomTranscript(server) {
        return { view: customTranscript(policy, server), observer: null };
    };
}

function localHttpDefinition<
    const Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Scope extends ResourceScope,
    const Dependencies extends ResourceDependencies
>(
    input: LocalHttpServiceResourceInput<Name, ConsumerHandle, Scope, Dependencies>,
    policy: LocalHttpTranscriptPolicy | null
): LocalHttpDefinition<Name, LocalHttpResourceHandle<ConsumerHandle, unknown>, Scope, Dependencies> {
    const observers = new WeakMap<LocalHttpServer, LocalHttpTranscriptObserver>();
    const captures = new WeakMap<LocalHttpServer, HttpFailureCapture>();
    async function closeObservation(server: LocalHttpServer): Promise<void> {
        observers.get(server)?.dispose();
        observers.delete(server);
        await captures.get(server)?.close();
        captures.delete(server);
    }

    return {
        name: input.name,
        scope: input.scope,
        requirements: input.requirements,
        dependencies: input.dependencies,
        address: input.address,
        start(context: LocalServiceCreationContext<Dependencies>): LocalHttpServer {
            return input.createServer(context);
        },
        async ready(server: LocalHttpServer, context: LocalServiceCreationContext<Dependencies>) {
            const createTranscript = prepareServiceTranscript(policy);
            await listen(server, context.address);
            const endpoint = serverEndpoint(server, context.address.host);
            const { view, observer } = createTranscript(
                server,
                `http://${endpoint.host}:${endpoint.port}`,
                input.scope
            );
            if (observer !== null) {
                observers.set(server, observer);
            }
            const capture = policy?.kind === 'disabled' ? null : observeHttpFailureArtifacts(input.name, view);
            if (capture !== null) {
                captures.set(server, capture);
            }

            return withTranscript(
                input.handle(
                    localHttpServiceHandle(endpoint, view),
                    server,
                    context
                ),
                view
            );
        },
        async dispose(server: LocalHttpServer, context: LocalServiceDisposalContext<Dependencies>) {
            try {
                await closeServer(server);
            } finally {
                try {
                    await closeObservation(server);
                } finally {
                    await input.dispose(server, context);
                }
            }
        }
    };
}

export const createLocalHttpServiceResource: CreateLocalHttpServiceResource = localHttpServiceFactory(
    localHttpDefinition
);
