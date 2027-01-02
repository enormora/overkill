import { defaultTestNodes } from '../../test-backbone/test-node-registry.ts';
import { isOwnedTestNode, type TestNode as OwnedTestNode } from '../../test-backbone/test-node.ts';

const { factory, owner } = defaultTestNodes();

export const {
    createSkippedTestCase,
    createSuite,
    createTable,
    createTestCase,
    createThrowingTestCase
} = factory;

export function ownsTestNode(value: unknown): value is OwnedTestNode {
    return isOwnedTestNode(value, owner);
}

export type {
    AssertionResult
} from '../../assertion-protocol/assertion-node.ts';
export type {
    NonEmptyReadonlyArray,
    ResolvableSourceLocation
} from '../../assertion-protocol/assertion-node-shape.ts';
export { captureSourceLocation, unknownSourceLocation } from '../../assertion-protocol/source-location.ts';
export { forwardAssertionSourceLocations } from '../../assertion-protocol/source-location-forwarding.ts';
export type { InFlightTask } from '../../test-backbone/async-control.ts';
export { defineBodyReference } from '../../test-backbone/body-reference.ts';
export type { BodyReference } from '../../test-backbone/body-reference.ts';
export { attachDocumentOpener } from '../../test-backbone/document-opener.ts';
export type { OpenTestDocument, TestDocument } from '../../test-backbone/remote-case-body.ts';
export { millisecondsUntilSoftTimeout } from '../../test-backbone/soft-timeout.ts';
export { workIdentityKey } from '../../test-backbone/identity.ts';
export type { TestFamilyId, WorkId } from '../../test-backbone/identity.ts';
export type {
    AttachmentLimits,
    AttachmentMetadata,
    AttachmentWriter,
    RuntimeAttachmentArtifact,
    RuntimeAttachments
} from '../../test-backbone/runtime-attachment.ts';
export {
    attachTestBodyFamily,
    attachTestBodyOrigin,
    attachTestBodyWorkloadResolver,
    captureTestBodyOrigin,
    forwardTestBodyFamily,
    forwardTestBodyResources,
    isBodyReference,
    mapBodyReference
} from '../../test-backbone/test-body.ts';
export type { BodyImplementation, TestBodyFamilyAttachment } from '../../test-backbone/test-body.ts';
export {
    attachTestBodyResourceAttachments,
    hasTestBodyResourceAttachments
} from '../../test-backbone/test-body-resource-attachment.ts';
export type {
    ResourceAttachedTestBody,
    TestBodyDirectResourceAttachmentSummary,
    TestBodyExecutionRequirementSummary,
    TestBodyLeafRuntimeSummary,
    TestBodyResourceAttachments,
    TestBodyResourceSummary,
    TestBodyRuntimeSummary
} from '../../test-backbone/test-body-resource-attachment.ts';
export type {
    CaptureMode,
    DuplicateExecutionControl,
    TestAnnotationsInput,
    TestControlsInput
} from '../../test-backbone/test-data.ts';
export type { Suite, Table, TableOptions, TestCase, TestNode } from '../../test-backbone/test-node.ts';
export type {
    TestBody,
    TestRandom,
    TestScope,
    TestScopeAssertContext,
    ThrowingTestBody,
    ThrowingTestScope
} from '../../test-backbone/test-scope.ts';
