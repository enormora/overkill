import { z } from 'zod';
import { defineMacro, suite, test } from '../authoring/test-node-authoring.ts';
import { nativeRule } from './rule-implementation.ts';
import { configuredGeneration, resolveRuleConfig, selectConfigs } from './configuration-selection.ts';
import { invalidExamples, validExamples } from './rule-examples.ts';
import { observeRule, ruleCheck } from './rule-observation.ts';
import { propertyNodes } from './rule-properties.ts';
import type {
    ResolveRuleConfig,
    RuleConfigInput,
    TypeScriptRuleDefinition,
    RuleConfiguration,
    RuleDefinition,
    RuleGeneration,
    NativeRuleDefinition,
    RuleTests
} from './rule-definition.ts';

const defaultGeneration: RuleGeneration = {
    syntax: 'javascript',
    filename: 'rule-test.js',
    convergence: { kind: 'disabled' }
};

function readDefaultSelection(value: Readonly<Record<string, unknown>>): unknown {
    return Object.hasOwn(value, 'defaultConfigs') ? Reflect.get(value, 'defaultConfigs') : 'all';
}

function buildConfigurations<Name extends string>(
    definition: TypeScriptRuleDefinition<Name>,
    resolveConfig: ResolveRuleConfig
): readonly RuleConfiguration[] {
    const generation = configuredGeneration(definition, defaultGeneration);
    const named: Readonly<Record<string, RuleConfigInput>> = definition.configs;
    const entries: readonly (readonly [string, RuleConfigInput])[] = [ [ 'base', {} ], ...Object.entries(named) ];
    const base = resolveConfig(definition);
    return entries.map(function buildConfiguration([ name, overlay ]) {
        return {
            name,
            config: [ base, resolveConfig(overlay) ],
            generation: configuredGeneration(overlay, generation)
        };
    });
}

function validateDefinition(value: Readonly<Record<string, unknown>>): void {
    z
        .object({
            name: z.string().trim().min(1),
            rule: z.object({ create: z.function() }),
            configs: z.record(z.string(), z.object({})),
            valid: z.array(z.unknown()),
            invalid: z.array(z.unknown())
        })
        .parse(value);
    const configs: unknown = Reflect.get(value, 'configs');
    if (typeof configs === 'object' && configs !== null && Object.hasOwn(configs, 'base')) {
        throw new TypeError('The configuration name base is reserved.');
    }
}

function buildRuleTests<Name extends string>(
    input: TypeScriptRuleDefinition<Name>,
    resolveConfig: ResolveRuleConfig
): RuleTests {
    validateDefinition(input);
    const definition: NativeRuleDefinition<Name> = { ...input, rule: nativeRule(input.rule) };
    const configurations = buildConfigurations(definition, resolveConfig);
    const defaults = selectConfigs(definition.configs, readDefaultSelection(definition));
    const examples = [
        ...validExamples(definition, configurations, defaults, resolveConfig),
        ...invalidExamples(definition, configurations, defaults, resolveConfig)
    ];
    const selected = configurations.filter(function reachable(configuration) {
        return defaults.includes(configuration.name) || examples.some(function owns(example) {
            return example.configName === configuration.name;
        });
    });
    return {
        examples: defineMacro(function exampleSuite() {
            return suite(
                definition.name,
                examples.map(function exampleNode(example) {
                    return test(example.title, function checkExample(scope) {
                        scope.assert(ruleCheck, 'ESLint example', observeRule(example.run, scope.signal));
                        return scope.assert.collect();
                    });
                })
            );
        }),
        properties: defineMacro(function propertySuite() {
            return suite(definition.name, propertyNodes(definition.rule, selected, examples));
        })
    };
}

export function defineRuleTests<const Name extends string>(input: RuleDefinition<Name>): RuleTests {
    return buildRuleTests(input, resolveRuleConfig.bind(null, null));
}

export async function defineTypeScriptRuleTests<const Name extends string>(
    input: TypeScriptRuleDefinition<Name>
): Promise<RuleTests> {
    const { createTypeScriptRuleParser } = await import('./typescript-parser.ts');
    return buildRuleTests(input, resolveRuleConfig.bind(null, createTypeScriptRuleParser));
}
