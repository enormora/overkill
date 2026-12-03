import type { RuleTester } from 'eslint';
import { z } from 'zod';
import { executeValidExample, executeInvalidExample } from './example-execution.ts';
import { errorExpectations } from './diagnostic-expectations.ts';
import { selectConfigs } from './configuration-selection.ts';
import type {
    ConfiguredExample,
    ResolveRuleConfig,
    NativeRuleDefinition,
    RuleConfiguration
} from './rule-definition.ts';

function caseSelection(value: Readonly<Record<string, unknown>>): unknown {
    return Object.hasOwn(value, 'configs') ? Reflect.get(value, 'configs') : null;
}

function checkFields(value: Readonly<Record<string, unknown>>): void {
    const allowed = new Set([
        'code',
        'name',
        'configs',
        'options',
        'filename',
        'languageOptions',
        'settings',
        'errors',
        'output',
        'processor',
        'language'
    ]);
    for (const key of Object.keys(value)) {
        if (!allowed.has(key)) {
            throw new TypeError(`Unsupported rule case field ${key}.`);
        }
    }
    z.object({ code: z.string(), options: z.array(z.unknown()).optional(), filename: z.string().optional() }).parse(
        value
    );
}

function checkValidCase(value: Readonly<Record<string, unknown>>): void {
    checkFields(value);
    if (Object.hasOwn(value, 'errors') || Object.hasOwn(value, 'output')) {
        throw new TypeError('Valid cases must not contain error or fix expectations.');
    }
}

function checkInvalidCase(value: Readonly<Record<string, unknown>>): void {
    checkFields(value);
    z
        .object({
            errors: errorExpectations,
            output: z.union([ z.string(), z.null() ]).optional()
        })
        .parse(value);
    if (value.output === value.code) {
        throw new TypeError('Use null or omit output when no fix is expected.');
    }
}

function cloneExampleOptions<Value extends Pick<RuleTester.ValidTestCase, 'options'>>(value: Value): Value {
    return { ...value, options: structuredClone(value.options ?? []) };
}

function matchingConfigurations(
    configurations: readonly RuleConfiguration[],
    names: readonly string[]
): readonly RuleConfiguration[] {
    return names.map(function named(name) {
        const configuration = configurations.find(function matches(value) {
            return value.name === name;
        });
        if (configuration === undefined) {
            throw new TypeError(`Missing configuration ${name}.`);
        }
        return configuration;
    });
}

export function validExamples<Name extends string>(
    definition: NativeRuleDefinition<Name>,
    configurations: readonly RuleConfiguration[],
    defaults: readonly string[],
    resolveConfig: ResolveRuleConfig
): readonly ConfiguredExample[] {
    return definition.valid.flatMap(function validCase(input, index) {
        const raw = typeof input === 'string' ? { code: input } : input;
        checkValidCase(raw);
        const { configs: selection, ...example } = { ...raw, configs: caseSelection(raw) };
        const names = selection === null ? defaults : selectConfigs(definition.configs, selection);
        return matchingConfigurations(configurations, names).map(function expand(configuration) {
            const value = cloneExampleOptions(example);
            const config = [ ...configuration.config, resolveConfig(value) ];
            return {
                title: `valid ${index + 1}: ${configuration.name}`,
                configName: configuration.name,
                config,
                value,
                run() {
                    executeValidExample(definition.rule, value, config);
                }
            };
        });
    });
}

export function invalidExamples<Name extends string>(
    definition: NativeRuleDefinition<Name>,
    configurations: readonly RuleConfiguration[],
    defaults: readonly string[],
    resolveConfig: ResolveRuleConfig
): readonly ConfiguredExample[] {
    return definition.invalid.flatMap(function invalidCase(raw, index) {
        checkInvalidCase(raw);
        const { configs: selection, ...example } = { ...raw, configs: caseSelection(raw) };
        const names = selection === null ? defaults : selectConfigs(definition.configs, selection);
        return matchingConfigurations(configurations, names).map(function expand(configuration) {
            const value = {
                ...cloneExampleOptions(example),
                errors: structuredClone(example.errors)
            };
            const config = [ ...configuration.config, resolveConfig(value) ];
            return {
                title: `invalid ${index + 1}: ${configuration.name}`,
                configName: configuration.name,
                config,
                value,
                run() {
                    executeInvalidExample(definition.rule, value, config);
                }
            };
        });
    });
}
