import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite } from '@overkill-dev/test';

import { adapterUrl, engineUrl, configUrl } from './support/stryker-fixture-modules.ts';
import { executeMutationScript } from './support/stryker-script.ts';
import { strykerCatalogScript } from './support/stryker-catalog-scripts.ts';
import { mutationExecutionModes } from './support/stryker-execution-modes.ts';

const restrictions = [ 'all-files', 'listed-files', 'skips' ] as const;

export const testNode = suite(
    'Stryker catalog execution',
    [ table({
        title: 'freshState freezes the catalog',
        cases: mutationExecutionModes,
        caseTitle({ processModel, freshState }) {
            return [ processModel, String(freshState) ].join(', ');
        },
        async test(scope) {
            const { processModel, freshState } = scope.parameters;

            const createdDirectory = await mkdtemp(join(tmpdir(), 'overkill-stryker-catalog-'));
            const cwd = await realpath(createdDirectory);
            scope.cleanup(async function removeProject() {
                await rm(cwd, { recursive: true, force: true });
            });
            const output = await executeMutationScript(strykerCatalogScript, [
                adapterUrl,
                engineUrl,
                configUrl,
                processModel,
                String(freshState),
                JSON.stringify(restrictions),
                import.meta.resolve('@stryker-mutator/api/test-runner')
            ], cwd);
            scope.assert.equal(output, 'all-files passed\nlisted-files passed\nskips passed\n');
            return scope.assert.collect();
        }
    }) ]
);
