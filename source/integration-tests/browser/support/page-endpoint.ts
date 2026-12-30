import { createPageTestEndpoint, type PageTestEndpoint } from '../../../in-page/page-test-endpoint.ts';
import { createTestPlanFromTestFiles, runPageTest } from '../../../packages/browser/in-page.entry-point.ts';
import { isTestNode } from '../../../test-backbone/test-node.ts';
import { pageDocument } from './page-globals.ts';

function readTestNode(testModule: unknown): unknown {
    return typeof testModule === 'object' && testModule !== null ? Reflect.get(testModule, 'testNode') : null;
}

export const endpoint: PageTestEndpoint = createPageTestEndpoint({
    async loadPlan(file) {
        const url = new URL(file, pageDocument().baseURI);
        const testNode = readTestNode(await import(url.href));
        if (!isTestNode(testNode)) {
            throw new TypeError(`${file} belongs to another edition of the test package.`);
        }
        return createTestPlanFromTestFiles({
            files: [ { file, testNode } ],
            root: { annotations: {}, controls: {}, title: 'page' }
        });
    },
    runPageTest
});
