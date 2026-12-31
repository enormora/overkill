import assert from 'node:assert/strict';
import type { TestCase } from '../packages/engine/engine.entry-point.ts';
import { property, type PropertySampleScope } from '../packages/property/property.entry-point.ts';
import type { ConfigContract, ConfigGeneration, ConfigInput, ConfigSource } from './config-definition.ts';
import { createConfigExecution, stableObservation, type ConfigExecution } from './config-execution.ts';
import { acceptsConfigInput, checkConfigContract } from './config-contracts.ts';
import { configInputs } from './config-generation.ts';
import { assertConfigOperation } from './config-assertions.ts';
import { trialInput, type ConfigSeeds, type ConfigTrial } from './config-seeds.ts';

type ConfigPropertyRequest = {
    readonly generation: ConfigGeneration<string>;
    readonly source: ConfigSource;
    readonly contract: ConfigContract;
};
type PreparedConfigProperty = ConfigPropertyRequest & { readonly execution: ConfigExecution; };

function rejectsInput(execution: ConfigExecution, input: ConfigInput): boolean {
    try {
        return !acceptsConfigInput(execution, input);
    } catch {
        return false;
    }
}

function checkInput(request: PreparedConfigProperty, input: ConfigInput, signal: AbortSignal): boolean {
    const { contract, execution } = request;
    if (!acceptsConfigInput(execution, input)) {
        return false;
    }
    const first = stableObservation(checkConfigContract(execution, input, contract, signal), execution.root);
    if (contract.kind === 'repeatability') {
        assert.deepEqual(
            stableObservation(checkConfigContract(execution, input, contract, signal), execution.root),
            first,
            'Config execution is not repeatable.'
        );
    }
    return true;
}

async function checkTrial(
    request: PreparedConfigProperty,
    seeds: ConfigSeeds,
    trial: ConfigTrial,
    scope: PropertySampleScope<ConfigTrial>
): Promise<void> {
    const outcome = await assertConfigOperation(scope, request.contract.kind, function check() {
        return checkInput(request, trialInput(trial, seeds), scope.signal);
    });
    if (outcome.kind === 'passed' && !outcome.value) {
        scope.inconclusive('The input is ignored or invalid under the current configuration.');
    }
}

export function configProperty(request: ConfigPropertyRequest, variant: string, seeds: ConfigSeeds): TestCase {
    const { generation, source, contract } = request;
    const execution = createConfigExecution(generation.project, source);
    return property({
        title: `${generation.title}: ${variant}: ${contract.kind}`,
        generator: configInputs(generation, source)
            .filter(function acceptedInput(input) {
                return !rejectsInput(execution, input);
            })
            .map(function trial(input): ConfigTrial {
                return { kind: 'generated', input };
            }),
        examples: seeds.sources.map(function seed(value) {
            return function original(): ConfigTrial {
                return { kind: 'fixture', fixture: value.title };
            };
        }),
        async test(trial, scope) {
            scope.failureKey(`${variant}:${contract.kind}`);
            await checkTrial({ ...request, execution }, seeds, trial, scope);
            return scope.assert.collect();
        }
    });
}
