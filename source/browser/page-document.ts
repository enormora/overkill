import type { Page } from 'playwright-core';
import {
    maximumReplyCharacters,
    requestRunnerError,
    type DocumentTestReply
} from '../in-page/document-test-reply.ts';
import { encodeDocumentTestRequest } from '../in-page/document-test-request.ts';
import type { PageTestEndpoint } from '../in-page/page-test-endpoint.ts';
import { workIdentityKey, type TestDocument } from '../packages/engine/test-backbone.entry-point.ts';
import type { DocumentTestRequest, RemoteCaseResult } from '../test-backbone/remote-case-body.ts';
import { documentTestReplySchema } from './document-test-reply-schema.ts';
import type { PageHarnessAddress } from './page-harness.ts';

type RemoteEndpoint = {
    readonly cancelTest: () => Promise<void>;
    readonly runTest: (request: string) => Promise<string>;
};

function crashedTest(request: DocumentTestRequest, message: string, cause: unknown): RemoteCaseResult {
    return { kind: 'crashed', runnerErrors: [ requestRunnerError(request, { cause, message, subtype: 'crash' }) ] };
}

function parseReply(message: string): DocumentTestReply | Error {
    try {
        return documentTestReplySchema.parse(JSON.parse(message));
    } catch (error) {
        return new TypeError('The page sent an invalid test result.', { cause: error });
    }
}

function answersRequest(reply: DocumentTestReply, request: DocumentTestRequest): boolean {
    return reply.attempt.index === request.attempt.index &&
        workIdentityKey(reply.work) === workIdentityKey(request.work);
}

function readReply(request: DocumentTestRequest, message: string): RemoteCaseResult {
    if (message.length > maximumReplyCharacters) {
        return crashedTest(request, 'The page sent a test result that is too large.', null);
    }
    const reply = parseReply(message);
    if (reply instanceof Error) {
        return crashedTest(request, reply.message, reply.cause);
    }
    return answersRequest(reply, request)
        ? reply.result
        : crashedTest(request, 'The page sent the result of another test.', null);
}

async function requestTest(endpoint: RemoteEndpoint, request: DocumentTestRequest): Promise<RemoteCaseResult> {
    try {
        return readReply(request, await endpoint.runTest(encodeDocumentTestRequest(request)));
    } catch (error) {
        return crashedTest(request, 'The page was closed or replaced before its test finished.', error);
    }
}

const cancelledBeforeStart: RemoteCaseResult = {
    kind: 'completed',
    outcome: { kind: 'inconclusive', reason: 'The test was cancelled before its page started it.' },
    runnerErrors: []
};

export function createTestDocument(endpoint: RemoteEndpoint): TestDocument {
    return {
        async runTest(request, signal) {
            if (signal.aborted) {
                return cancelledBeforeStart;
            }
            const cancellations: Promise<unknown>[] = [];
            function cancelTest(): void {
                cancellations.push(Promise.allSettled([ endpoint.cancelTest() ]));
            }
            signal.addEventListener('abort', cancelTest, { once: true });
            const result = await requestTest(endpoint, request);
            signal.removeEventListener('abort', cancelTest);
            await Promise.all(cancellations);
            return result;
        }
    };
}

export async function openTestDocument(page: Page, address: PageHarnessAddress): Promise<TestDocument> {
    await page.goto(address.documentUrl);
    const endpoint = await page.evaluateHandle<PageTestEndpoint>(
        `import(${JSON.stringify(address.endpointModuleUrl)}).then(({ endpoint }) => endpoint)`
    );
    return createTestDocument({
        async cancelTest() {
            await endpoint.evaluate(function cancelRunningTest(remote) {
                remote.cancelTest();
            });
        },
        async runTest(request) {
            return await endpoint.evaluate(async function runRequestedTest(remote, message) {
                return await remote.runTest(message);
            }, request);
        }
    });
}
