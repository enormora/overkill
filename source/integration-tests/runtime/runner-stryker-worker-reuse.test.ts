import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite } from '@overkill-dev/test';

import { adapterUrl, engineUrl, configUrl } from './support/stryker-fixture-modules.ts';
import { booleanSubject, writeInstrumentedSubject } from './support/stryker-instrumented-subject.ts';
import { executeMutationScript } from './support/stryker-script.ts';
import { strykerWorkerReuseScript, strykerHungCleanupScript } from './support/stryker-worker-reuse-scripts.ts';

export const testNode = suite(
    'Stryker surviving worker reuse',
    [ table({
        title: 'retains session state across sequential mutant invocations',
        cases: [
            {
                title: 'reuses the worker after unsafe invocations without blaming the next case',
                script: strykerWorkerReuseScript,
                expected: 'worker reuse passed\n',
                arguments: [ adapterUrl, engineUrl, configUrl ],
                needsInstrumentedSubject: true
            },
            {
                title: 'leaves a hung cleanup in the plugin worker to Stryker deadline recovery',
                script: strykerHungCleanupScript,
                expected: 'hung cleanup passed\n',
                arguments: [ import.meta.resolve('@stryker-mutator/core'), adapterUrl, engineUrl, configUrl ],
                needsInstrumentedSubject: false
            }
        ],
        caseTitle(scenario) {
            return scenario.title;
        },
        async test(scope) {
            const scenario = scope.parameters;

            const createdDirectory = await mkdtemp(join(tmpdir(), 'overkill-stryker-worker-reuse-'));
            const cwd = await realpath(createdDirectory);
            scope.cleanup(async function removeProject() {
                await rm(cwd, { recursive: true, force: true });
            });
            const argumentsWithSubject = scenario.needsInstrumentedSubject
                ? [ ...scenario.arguments, await writeInstrumentedSubject(cwd, booleanSubject) ]
                : scenario.arguments;
            const output = await executeMutationScript(scenario.script, argumentsWithSubject, cwd);
            scope.assert.equal(output, scenario.expected);
            return scope.assert.collect();
        }
    }) ]
);
