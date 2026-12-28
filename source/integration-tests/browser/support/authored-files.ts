import { isTestNode } from '../../../test-backbone/test-node.ts';
import type { TestPlanFromTestFilesOptions } from '../../../test-backbone/test-plan.ts';

const loadAuthoredFile = {
    async 'page-tests.ts'() {
        return await import('../fixtures/page-tests.ts');
    },
    async 'portable-tests.ts'() {
        return await import('../fixtures/portable-tests.ts');
    }
} as const;

export type AuthoredFile = keyof typeof loadAuthoredFile;
type TestFile = TestPlanFromTestFilesOptions['files'][number];

export function isAuthoredFile(name: string): name is AuthoredFile {
    return Object.hasOwn(loadAuthoredFile, name);
}

export async function loadTestFile(file: AuthoredFile): Promise<TestFile> {
    const { testNode }: { readonly testNode: unknown; } = await loadAuthoredFile[file]();
    if (!isTestNode(testNode)) {
        throw new TypeError(`${file} belongs to another edition of the test package.`);
    }
    return { file: `source/integration-tests/browser/fixtures/${file}`, testNode };
}
