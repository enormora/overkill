import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite } from '@overkill-dev/test';

import { adapterUrl, engineUrl, configUrl, runUrl } from './support/stryker-fixture-modules.ts';
import { writeInstrumentedSubject } from './support/stryker-instrumented-subject.ts';
import { executeMutationScript } from './support/stryker-script.ts';
import { strykerCancellationScript, strykerDisconnectScript } from './support/stryker-ownership-scripts.ts';

const scenarios = [
    {
        title: 'cancellation preserves the session and disposal closes admission',
        script: strykerCancellationScript,
        subject: null
    },
    {
        title: 'plugin worker death reaps its blocked invocation',
        script: strykerDisconnectScript,
        subject: 'export function value(){return true;}'
    }
];

export const testNode = suite(
    'Stryker invocation ownership',
    [ table({
        title: 'preserves invocation ownership across cancellation and disposal',
        cases: [ 'in-process', 'supervised-process' ].flatMap(
            function processBoundary(processModel) {
                return scenarios.map(function ownershipScenario(scenario) {
                    return { processModel, ...scenario };
                });
            }
        ),
        caseTitle({ processModel, title }) {
            return [ processModel, title ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel, script, subject } = scope.parameters;

            const createdDirectory = await mkdtemp(join(tmpdir(), 'overkill-stryker-ownership-'));
            const cwd = await realpath(createdDirectory);
            scope.cleanup(async function removeProject() {
                await rm(cwd, { recursive: true, force: true });
            });
            const mutant = subject === null ? 'null' : await writeInstrumentedSubject(cwd, subject);
            const output = await executeMutationScript(script, [
                adapterUrl,
                engineUrl,
                configUrl,
                mutant,
                processModel,
                runUrl
            ], cwd);
            scope.assert.equal(output, 'ownership passed\n');
            return scope.assert.collect();
        }
    }) ]
);
