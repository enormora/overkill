import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite, type TestScope } from '@overkill-dev/test';

import { adapterUrl, engineUrl, configUrl } from './support/stryker-fixture-modules.ts';
import { writeInstrumentedBooleanMutants } from './support/stryker-instrumented-subject.ts';
import { executeMutationScript } from './support/stryker-script.ts';
import {
    strykerTerminationScript,
    strykerTerminationCampaignScript,
    terminationSubject
} from './support/stryker-termination-scripts.ts';

async function createTerminationProject(cleanup: TestScope['cleanup']): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'overkill-stryker-termination-'));
    const cwd = await realpath(directory);
    cleanup(async function removeProject() {
        await rm(cwd, { recursive: true, force: true });
    });
    return cwd;
}

const boundaries = [
    { processModel: 'in-process', freshState: false },
    { processModel: 'in-process', freshState: true },
    { processModel: 'supervised-process', freshState: false }
] as const;
const nativeOperations = [ 'exit-zero', 'exit-nonzero', 'abort', 'signal' ] as const;
const phases = [ 'collection', 'body' ] as const;

type TerminationScenario = {
    readonly processModel: typeof boundaries[number]['processModel'];
    readonly freshState: boolean;
    readonly operations: readonly typeof nativeOperations[number][];
    readonly phase: typeof phases[number] | 'both';
    readonly invocation: 'dry' | 'mutant';
};

function dryTerminationScenarios(boundary: typeof boundaries[number]): readonly TerminationScenario[] {
    if (boundary.processModel === 'in-process' && !boundary.freshState) {
        return [
            { ...boundary, operations: [ 'exit-zero' ], phase: 'collection', invocation: 'dry' },
            { ...boundary, operations: [ 'abort' ], phase: 'body', invocation: 'dry' }
        ];
    }
    return [ { ...boundary, operations: [ 'exit-zero', 'abort' ], phase: 'both', invocation: 'dry' } ];
}

const scenarios: readonly TerminationScenario[] = boundaries.flatMap(function terminationBoundary(boundary) {
    const mutantPhases = boundary.processModel === 'in-process' ? [ 'both' ] as const : phases;
    return mutantPhases
        .map(function terminationPhase(phase): TerminationScenario {
            const freshState = boundary.freshState ||
                boundary.processModel === 'supervised-process' && phase === 'body';
            return { ...boundary, freshState, operations: nativeOperations, phase, invocation: 'mutant' };
        })
        .concat(dryTerminationScenarios(boundary));
});

function authorTerminationSubject(selected: readonly string[]): string {
    if (selected.length === 1) {
        return terminationSubject;
    }

    const exports = Array.from(selected.keys(), function exportMutants(index) {
        return `export function terminates${index}(){return true;}\nexport function control${index}(){return true;}`;
    });
    return exports.join('\n');
}

export const testNode = suite(
    'Stryker native termination',
    [ table({
        title: 'terminates active work across campaign lifecycle phases',
        cases: scenarios.map(function terminationScenario(scenario) {
            const { processModel, freshState, operations, phase, invocation } = scenario;
            return { processModel, freshState, operations, phase, invocation };
        }),
        caseTitle({ processModel, freshState, operations, phase, invocation }) {
            const phaseTitle = phase === 'both' ? 'collection + body' : phase;
            return [ processModel, String(freshState), operations.join(' + '), phaseTitle, invocation ].join(', ');
        },
        async test(scope) {
            const { processModel, freshState, operations, phase, invocation } = scope.parameters;

            const cwd = await createTerminationProject(scope.cleanup);
            const campaign = processModel === 'in-process' && !freshState;
            const admitted = phase === 'both' && invocation === 'mutant'
                ? [ ...operations, ...operations ]
                : operations;
            const subject = authorTerminationSubject(admitted);
            const input = JSON.stringify(
                campaign
                    ? { core: import.meta.resolve('@stryker-mutator/core'), subject }
                    : await writeInstrumentedBooleanMutants(cwd, subject)
            );
            const output = await executeMutationScript(
                campaign ? strykerTerminationCampaignScript : strykerTerminationScript,
                [
                    adapterUrl,
                    engineUrl,
                    configUrl,
                    processModel,
                    String(freshState),
                    admitted.join(','),
                    phase,
                    invocation,
                    input,
                    import.meta.resolve('@stryker-mutator/api/test-runner')
                ],
                cwd
            );
            scope.assert.equal(output, 'termination passed\n');
            return scope.assert.collect();
        }
    }) ]
);
