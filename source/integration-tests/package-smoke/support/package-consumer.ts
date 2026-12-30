import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createTestFacade, type AuthoringControls, type TestFacade, type TestScope } from '@overkill-dev/test';
import { defineResource } from '@overkill-dev/test/resources';
import { testWorkspace } from '../../../test-support/test-workspace.ts';
import { packageSmokeNodeModules } from './packaged-module.ts';

type BoundConsumerScope<Fixture> = TestScope & {
    readonly resources: { readonly consumer: Fixture; };
};
export type ConsumerScope<Facade> = Facade extends TestFacade<AuthoringControls, infer Scope> ? Scope : never;

export function packageConsumer<Fixture extends Readonly<Record<string, unknown>>>(
    name: string,
    createFixture: (directory: string) => Fixture
): TestFacade<AuthoringControls, BoundConsumerScope<Fixture>> {
    const consumer = defineResource({
        name: `${name} consumer`,
        scope: 'per-case',
        requirements: [],
        dependencies: { workspace: testWorkspace },
        async acquire(context) {
            const directory = context.dependencies.workspace;
            await symlink(packageSmokeNodeModules, join(directory, 'node_modules'), 'dir');
            return createFixture(directory);
        },
        dispose: null
    });
    return createTestFacade({ resources: { consumer } });
}
