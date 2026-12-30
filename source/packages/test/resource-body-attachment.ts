import {
    attachDocumentOpener,
    attachTestBodyResourceAttachments,
    type BodyReference,
    type ResourceAttachedTestBody
} from '../engine/test-backbone.entry-point.ts';
import { openAttachedDocument } from './document-opening.ts';
import {
    resourceWrapperSteps,
    type ResourceLifecycleScope,
    type ResourceWrapperAction,
    type TestBodyWithScope
} from './resource-wrapper-data.ts';
import { attachResourceImplementations } from './resource-wrapper-implementations.ts';
import { buildStepAttachments } from './resource-wrapper-metadata.ts';

export function attachResourceMetadata<Scope extends ResourceLifecycleScope, Result>(
    body: TestBodyWithScope<Scope, Result>,
    actions: readonly ResourceWrapperAction[]
): ResourceAttachedTestBody<TestBodyWithScope<Scope, Result>> {
    return attachTestBodyResourceAttachments(
        attachDocumentOpener(attachResourceImplementations(body, actions), openAttachedDocument(actions)),
        buildStepAttachments(actions)
    );
}

export function attachReferencedResourceMetadata(
    body: BodyReference<ResourceLifecycleScope, Promise<unknown>>,
    actions: readonly ResourceWrapperAction[]
): BodyReference<ResourceLifecycleScope, Promise<unknown>> {
    const referenced = attachResourceImplementations(body, actions);
    return resourceWrapperSteps(actions).length === 0
        ? referenced
        : attachTestBodyResourceAttachments(referenced, buildStepAttachments(actions));
}
