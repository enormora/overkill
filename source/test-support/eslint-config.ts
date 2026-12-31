import type { Linter } from 'eslint';
import { createRoot, createTestPlan, execute, type TestNode } from '../packages/engine/engine.entry-point.ts';

import { retainLoadedCoreRules } from '../eslint-test/core-rules.ts';
import type {
    ConfigDefinition,
    ConfigFixture,
    VirtualConfigProject
} from '../packages/eslint-test/eslint-test.entry-point.ts';

retainLoadedCoreRules();

export const emptyConfigProject: VirtualConfigProject = { kind: 'virtual', files: {} };
export function configDefinition(configs: readonly Linter.Config[]): ConfigDefinition<'basic'> {
    return {
        name: 'config contracts',
        configs: { basic: configs },
        project: emptyConfigProject,
        inventories: [],
        files: [],
        fixtures: [],
        generation: []
    };
}
export function parserMessageFixture(filename: string, message: string): ConfigFixture<'basic'> {
    return {
        title: 'parser message',
        configs: 'all',
        source: { kind: 'inline', filename, code: 'const value = 1;' },
        expect: {
            kind: 'custom',
            check(observation, scope) {
                scope.assert.equal(observation.messages[0]?.message, `Parsing error: ${message}`);
                return scope.assert.collect();
            }
        }
    };
}
export async function executeConfigNode(node: TestNode): Promise<Awaited<ReturnType<typeof execute>>> {
    return await execute(
        createTestPlan(createRoot({ title: 'config contracts', children: [ node ], annotations: {}, controls: {} }))
    );
}
