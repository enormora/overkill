import { defineBodyReference, type BodyReference } from '../test-backbone/body-reference.ts';
import { implementationFacts } from '../implementation-facts.ts';
import type {
    ImplementationFacts,
    ImplementationInputContext
} from '../implementation-reference.ts';

type ReferencedTestBodyFixture = {
    readonly body: BodyReference;
    readonly context: ImplementationInputContext;
    readonly facts: ImplementationFacts;
};
export function referencedTestBody(): ReferencedTestBodyFixture {
    const context = { projectRoot: '/project' };
    const body = defineBodyReference<null>({
        module: { moduleUrl: 'file:///project/body.ts', exportName: 'body' },
        realm: 'host',
        version: '1',
        input: null,
        dynamicModules: [],
        parseInput() {
            return null;
        }
    });
    const facts = implementationFacts(body.reference, context);
    return { body, context, facts };
}
