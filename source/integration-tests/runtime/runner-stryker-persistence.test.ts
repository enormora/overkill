import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite } from '@overkill-dev/test';

import { adapterUrl, engineUrl, configUrl } from './support/stryker-fixture-modules.ts';
import { executeMutationScript } from './support/stryker-script.ts';
import { booleanSubject, writeInstrumentedSubject } from './support/stryker-instrumented-subject.ts';
import { strykerPersistenceScript } from './support/stryker-persistence-scripts.ts';

const local = { processModel: 'in-process', freshState: false };
const fresh = { processModel: 'in-process', freshState: true };
const supervised = { processModel: 'supervised-process', freshState: false };
const retention = [ 'off', 'all' ];
const recovery = [ 'blocked-then-failures', 'failed-dry-recovery' ];
const persistenceChecks = [
    [
        { mode: supervised, persistence: [ 'blocked-then-timeout' ] },
        { mode: local, persistence: retention }
    ],
    [
        { mode: supervised, persistence: retention },
        { mode: local, persistence: recovery }
    ],
    [
        { mode: supervised, persistence: recovery },
        { mode: fresh, persistence: retention }
    ],
    [
        { mode: supervised, persistence: [ 'forbidden-output' ] },
        { mode: fresh, persistence: recovery }
    ]
];
export const testNode = suite('Stryker diagnostic persistence', [
    table({
        title: 'retains diagnostics across execution and persistence policies',
        cases: persistenceChecks,
        caseTitle(checks) {
            return checks
                .map(function describeCheck({ mode, persistence }) {
                    return `${mode.processModel}, fresh state ${String(mode.freshState)}, ${persistence.join(' + ')}`;
                })
                .join(' / ');
        },
        async test(scope) {
            const directory = await mkdtemp(join(tmpdir(), 'overkill-stryker-persistence-'));
            const cwd = await realpath(directory);
            scope.cleanup(async function removeProject() {
                await rm(cwd, { recursive: true, force: true });
            });
            const checks = await Promise.all(
                scope.parameters.map(async function prepareCheck({ mode, persistence }, index) {
                    const stateKey = String(index);
                    const scenarios = await Promise.all(persistence.map(async function prepareScenario(name) {
                        const sandbox = join(cwd, stateKey, name, 'sandbox');
                        await mkdir(sandbox, { recursive: true });
                        const serializedMutant = await writeInstrumentedSubject(sandbox, booleanSubject);
                        return { name, serializedMutant };
                    }));
                    return { ...mode, stateKey, scenarios };
                })
            );
            const output = await executeMutationScript(strykerPersistenceScript, [
                adapterUrl,
                engineUrl,
                configUrl,
                JSON.stringify(checks)
            ], cwd);
            const expected = scope
                .parameters
                .flatMap(function scenarios(check) {
                    return check.persistence;
                })
                .map(function completedScenario(name) {
                    return `${name} persistence passed\n`;
                })
                .join('');
            scope.assert.equal(output, expected);
            return scope.assert.collect();
        }
    })
]);
