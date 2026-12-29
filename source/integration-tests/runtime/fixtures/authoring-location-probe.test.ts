import { resolveSourceLocations } from '../../../assertion-protocol/source-location.ts';
import type { TestNode } from '../../../test-backbone/test-node.ts';

type AuthorNode = () => Promise<TestNode>;

const authors: Readonly<Record<string, AuthorNode>> = {
    async test() {
        const { skippedTest } = await import('../../../packages/test/test.entry-point.ts');
        return skippedTest('authored', 'only its location matters');
    },
    async compatibility() {
        const { throwingTest } = await import('../../../packages/test/compatibility.entry-point.ts');
        return throwingTest('authored', function passes() {
            return undefined;
        });
    }
};

const author = authors[process.argv[2] ?? ''];
if (author === undefined) {
    throw new TypeError('Select the entry that authors the test.');
}
const { definitionLocations } = await author();
process.stdout.write(JSON.stringify(resolveSourceLocations(definitionLocations)));
