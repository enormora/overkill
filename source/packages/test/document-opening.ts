import type { OpenTestDocument, TestDocument } from '../engine/test-backbone.entry-point.ts';
import { provisionSelectedDocument } from '../resources/resource-composition.entry-point.ts';
import { resourceWrapperLifecycleError } from '../../resources/resource-wrapper-error.ts';
import { runtimeContextForStep } from '../../resources/resource-lifecycle-composition.ts';
import { acquireComposedResources, disposeComposedResources } from './composed-resource-acquisition.ts';
import { stepRuntimeGraphs, type ResourceWrapperAction } from './resource-wrapper-data.ts';

const messages = {
    acquisitionFailure: 'Browser document acquisition failed.',
    disposalFailure: 'Browser document disposal failed.'
};

function isTestDocument(value: unknown): value is TestDocument {
    return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'runTest') === 'function';
}

export function openAttachedDocument(actions: readonly ResourceWrapperAction[]): OpenTestDocument {
    return async function openDocument(host, work) {
        const [ runtime ] = stepRuntimeGraphs(actions).flatMap(function selectDocument(graph) {
            const provisioning = graph.kind === 'composed-runtimes' ? null : provisionSelectedDocument(graph, work);
            return provisioning === null ? [] : [ provisioning ];
        });
        if (runtime === undefined) {
            throw resourceWrapperLifecycleError('This test has no runtime that provides a browser document.', work);
        }
        const session = await acquireComposedResources([ { kind: 'runtime', runtime } ], host.signal, messages);
        host.cleanup(async function closeDocument() {
            await disposeComposedResources(session, messages);
        });
        const document: unknown = Reflect.get(runtimeContextForStep(runtime, session), 'document');
        if (!isTestDocument(document)) {
            throw resourceWrapperLifecycleError('The runtime did not provide a browser document.', document);
        }
        return document;
    };
}
