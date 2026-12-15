import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineMacro, table, type TestScope } from '@overkill-dev/test';

import { defaultRunRequest } from '../../../test-support/run-command-factory.ts';
import { normalizeConfig, orchestrator, type RunCommand } from '../../../packages/run/run.entry-point.ts';
import { assertCompletedBenchmarks } from './process-evidence-assertions.ts';

const fixture = 'source/integration-tests/runtime/fixtures/external-process.bench.test.ts';
const boundaries = [ 'reuse', 'fresh-worker-per-unit', 'supervised-process' ] as const;
type Boundary = typeof boundaries[number];

type ProcessProbe = 'pipe child probe' | 'terminal interaction';

async function commandFor(cleanup: TestScope['cleanup'], boundary: Boundary, probe: ProcessProbe): Promise<RunCommand> {
    const directory = await mkdtemp(join(tmpdir(), 'overkill-external-'));
    cleanup(async function removeState() {
        await rm(directory, { recursive: true, force: true });
    });
    return {
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({
            profile: 'commands',
            selection: { kind: 'filter', filter: { kind: 'equals', field: 'title', value: probe } }
        }),
        config: normalizeConfig({
            runtimeStateDir: directory,
            profiles: {
                commands: {
                    testFamily: 'benchmark',
                    files: { include: [ fixture ] },
                    timeouts: { collectionMilliseconds: 30_000 },
                    execution: boundary === 'supervised-process'
                        ? { processModel: 'supervised-process' }
                        : { processModel: 'worker-pool', workerLifecycle: boundary }
                }
            }
        })
    };
}

export const testProcessProbe = defineMacro(function (probe: ProcessProbe) {
    return table({
        title: probe,
        cases: boundaries,
        caseTitle(boundary) {
            return boundary;
        },
        async test(scope) {
            const boundary = scope.parameters;

            const command = await commandFor(scope.cleanup, boundary, probe);
            const listed = await orchestrator.bench.list(command, { timing: null });
            scope.assert.equal(listed.facts.cases.length, 1);
            const result = await orchestrator.bench.run(command, { timing: null });
            scope.assert(assertCompletedBenchmarks, result, probe === 'pipe child probe' ? 'pipe' : 'terminal');
            return scope.assert.collect();
        }
    });
});
