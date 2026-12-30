import { attachedDocumentRuntime, runsInBrowserDocument } from './body-placement.ts';
import type { OpenTestDocument } from './remote-case-body.ts';
import { CaseRunnerError } from './runner-error.ts';
import type { TestPlanCase } from './test-plan.ts';

const documentOpenerBrand = Symbol.for('@overkill-dev/engine/DocumentOpener');

type DocumentOpeningBody = { readonly [documentOpenerBrand]: OpenTestDocument; };

export function attachDocumentOpener<Body extends (scope: never) => unknown>(
    body: Body,
    openDocument: OpenTestDocument
): Body {
    Object.defineProperty(body, documentOpenerBrand, { value: openDocument });
    return body;
}

function opensDocument(body: unknown): body is DocumentOpeningBody {
    return typeof body === 'function' && Object.hasOwn(body, documentOpenerBrand);
}

function refuseDocument(message: string): OpenTestDocument {
    return async function rejectDocument() {
        throw new CaseRunnerError(message, { cause: null, subtype: 'runtime-policy' });
    };
}

export function documentOpenerFor(testCase: TestPlanCase): OpenTestDocument | null {
    const runtime = attachedDocumentRuntime(testCase.resourceAttachments);
    if (runtime === null || testCase.execution.kind === 'skip') {
        return null;
    }
    const placement = `Runtime "${runtime.name}" runs test bodies in a browser document`;
    if (!runsInBrowserDocument(testCase.workId)) {
        return refuseDocument(`${placement}. Expand the runtimes of the test plan before running it.`);
    }
    const { body } = testCase.execution;
    return opensDocument(body)
        ? body[documentOpenerBrand]
        : refuseDocument(`${placement}, but this test body cannot open it.`);
}
