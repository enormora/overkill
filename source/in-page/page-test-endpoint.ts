import type { WorkId } from '../test-backbone/identity.ts';
import type { DocumentTestRequest, RemoteCaseResult } from '../test-backbone/remote-case-body.ts';
import { expandRuntimeMatrices } from '../test-backbone/runtime-matrix-expansion.ts';
import type { TestPlan } from '../test-backbone/test-plan.ts';
import type { ExecutedCase } from '../test-backbone/test-result.ts';
import { encodeDocumentTestReply, requestRunnerError } from './document-test-reply.ts';
import { decodeDocumentTestRequest } from './document-test-request.ts';
import type { RunPageTest } from './page-test-runner.ts';

export type PageTestEndpoint = {
    readonly cancelTest: () => void;
    readonly runTest: (request: string) => Promise<string>;
};

export type PageTestEndpointDependencies = {
    readonly loadPlan: (file: string) => Promise<TestPlan>;
    readonly runPageTest: RunPageTest;
};

function remoteResult(executed: ExecutedCase): RemoteCaseResult {
    const { result, runnerErrors } = executed;
    return result.outcome === null
        ? { kind: 'crashed', runnerErrors }
        : { kind: 'completed', outcome: result.outcome, runnerErrors };
}

function testFile(work: WorkId): string {
    const { file, title } = work.case;
    if (file === null) {
        throw new TypeError(`The test "${title}" has no file.`);
    }
    return file;
}

function unavailableTest(request: DocumentTestRequest, error: unknown): RemoteCaseResult {
    const reason = error instanceof Error ? error.message : String(error);
    const message = `The page could not load the test: ${reason}`;
    return {
        kind: 'completed',
        outcome: { kind: 'inconclusive', reason: message },
        runnerErrors: [ requestRunnerError(request, { cause: error, message, subtype: 'loader' }) ]
    };
}

export function createPageTestEndpoint(dependencies: PageTestEndpointDependencies): PageTestEndpoint {
    const { loadPlan, runPageTest } = dependencies;
    const cancellation = new AbortController();

    async function runRequestedTest(request: DocumentTestRequest): Promise<RemoteCaseResult> {
        const { attempt, seed, work } = request;
        try {
            const plan = expandRuntimeMatrices(await loadPlan(testFile(work)));
            const { signal } = cancellation;
            const { executed } = await runPageTest({ attempt, plan, seed, signal, timeoutMilliseconds: null, work });
            return remoteResult(executed);
        } catch (error) {
            return unavailableTest(request, error);
        }
    }

    return {
        cancelTest() {
            cancellation.abort();
        },
        async runTest(message) {
            const request = decodeDocumentTestRequest(message);
            return encodeDocumentTestReply(request, await runRequestedTest(request));
        }
    };
}
