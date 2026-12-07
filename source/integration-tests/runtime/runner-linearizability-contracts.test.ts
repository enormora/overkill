import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { table, suite } from '@overkill-dev/test';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';

import type { RunResult } from '../../packages/engine/engine.entry-point.ts';
import {
    replayWitnessRunner as orchestrator,
    replayContractProject as replayProject
} from '../../test-support/replay-witness-fixture.ts';
import { type ReplayProject, writeReplayCase } from '../../test-support/replay-project-fixture.ts';
import { unstableLinearizabilitySource } from './support/comparison-replay-source.ts';

const assertUnconfirmedInputs = defineCompositeAssertion({
    name: 'unconfirmed inputs',
    async assert(check, result: RunResult, project: ReplayProject) {
        const evidence = result.perTest[0]?.property?.invocations[0];
        if (evidence === undefined) {
            return check.defined(evidence);
        }
        const initialChecks = check.group([
            check.defined(evidence),
            check.equal(evidence.shrinkStatus, 'non-reproducible'),
            check.equal(evidence.confirmedWitness, null)
        ]);
        const files = await readdir(path.join(project.cwd, '.overkill'), { recursive: true });
        return check.group([
            initialChecks,
            check.false(files.some(function witness(file) {
                return file.endsWith('.witness.json');
            })),
            check.false(files.some(function corpus(file) {
                return file.includes('corpus');
            }))
        ]);
    }
});

export const testNode = suite(
    'runner linearizability contracts',
    [ table({
        title: 'does not persist unconfirmed inputs',
        cases: [ 'in-process', 'supervised-process' ] as const,
        caseTitle(processModel) {
            return processModel;
        },
        async test(scope) {
            const project = await replayProject(scope.cleanup, {
                testFamily: 'property',
                files: { include: [ 'case.test.ts' ] },
                execution: { processModel: scope.parameters, scheduling: 'serial' },
                property: { newTrials: 1, maxAutomaticEdges: 0, maxExhaustiveValues: 0 },
                timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 5000, hardMilliseconds: 10_000 }
            });
            await writeReplayCase(project, unstableLinearizabilitySource());
            const result = await orchestrator.run(project.command);
            scope.assert.equal(result.summary.failed, 1);
            scope.assert.deepEqual(result.runnerErrors, []);
            await scope.assert(assertUnconfirmedInputs, result, project);
            return scope.assert.collect();
        }
    }) ]
);
