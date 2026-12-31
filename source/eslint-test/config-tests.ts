import { defineMacro, suite, test } from '../authoring/test-node-authoring.ts';
import type { AssertionResult, TestCase, TestScope } from '../packages/engine/engine.entry-point.ts';
import type {
    ConfigDefinition,
    ConfigGeneration,
    ConfigTests,
    ConfigSource,
    ConfigSelectionSet
} from './config-definition.ts';
import { configNames, generationContracts, validateConfigDefinition } from './config-validation.ts';
import { prepareFileCheck, prepareInventoryCheck } from './config-checks.ts';
import { prepareFixtureCheck } from './config-fixtures.ts';
import { assertConfigOperation } from './config-assertions.ts';
import { configProperty } from './config-properties.ts';
import type { ConfigSeeds } from './config-seeds.ts';

function configCase(
    title: string,
    label: string,
    run: (scope: TestScope) => Promise<AssertionResult | null>
): TestCase {
    return test(title, async function check(scope) {
        const outcome = await assertConfigOperation(scope, label, async function operation() {
            return await run(scope);
        });
        if (outcome.kind === 'passed' && outcome.value !== null) {
            return outcome.value;
        }
        return scope.assert.collect();
    });
}

function selectedConfigs(
    definition: ConfigDefinition<string>,
    selection: ConfigSelectionSet<string>
): readonly (readonly [string, ConfigSource])[] {
    const names = configNames(Object.keys(definition.configs), selection);
    return Object.entries(definition.configs).filter(function selected([ name ]) {
        return names.includes(name);
    });
}

function propertySeeds(
    definition: ConfigDefinition<string>,
    generation: ConfigGeneration<string>,
    name: string
): ConfigSeeds {
    const sources = definition.fixtures.filter(function eligible(fixture) {
        if (fixture.expect.kind !== 'custom' && fixture.expect.diagnostics.kind === 'parse-failure') {
            return false;
        }
        const selected = configNames(Object.keys(definition.configs), fixture.configs);
        return selected.includes(name) &&
            (generation.generator.kind === 'custom' || fixture.source.filename === generation.generator.filename);
    });
    return { project: definition.project, sources };
}

export type ConfigTestOperations = {
    readonly prepareInventory: typeof prepareInventoryCheck;
    readonly prepareFile: typeof prepareFileCheck;
    readonly prepareFixture: typeof prepareFixtureCheck;
};
function configurationChecks(
    definition: ConfigDefinition<string>,
    operations: ConfigTestOperations
): readonly TestCase[] {
    const { project } = definition;
    const inventories = definition.inventories.flatMap(function inventory(entry) {
        return selectedConfigs(definition, entry.configs).map(function variant([ name, source ]) {
            const check = operations.prepareInventory(project, source, entry);
            return configCase(`${entry.title}: ${name}`, 'Rule inventory', async function run() {
                await check();
                return null;
            });
        });
    });
    const files = definition.files.flatMap(function file(entry) {
        return selectedConfigs(definition, entry.configs).map(function variant([ name, source ]) {
            const check = operations.prepareFile(project, source, entry);
            return configCase(`${entry.title}: ${name}`, 'Effective configuration', async function run() {
                await check();
                return null;
            });
        });
    });
    return [ ...inventories, ...files ];
}

function configurationFixtures(
    definition: ConfigDefinition<string>,
    operations: ConfigTestOperations
): readonly TestCase[] {
    return definition.fixtures.flatMap(function fixture(entry) {
        return selectedConfigs(definition, entry.configs).map(function variant([ name, source ]) {
            const check = operations.prepareFixture(definition.project, source, entry);
            return configCase(`${entry.title}: ${name}`, 'Config fixture', check);
        });
    });
}

function configurationProperties(definition: ConfigDefinition<string>): readonly TestCase[] {
    return definition.generation.flatMap(function target(entry) {
        return selectedConfigs(definition, entry.configs).flatMap(function variant([ name, source ]) {
            const seeds = propertySeeds(definition, entry, name);
            return generationContracts(entry).map(function contract(value) {
                return configProperty({ generation: entry, source, contract: value }, name, seeds);
            });
        });
    });
}

export function createConfigTests<const Name extends string>(
    definition: ConfigDefinition<Name>,
    operations: ConfigTestOperations
): ConfigTests {
    validateConfigDefinition(definition);
    return {
        checks: defineMacro(function checks() {
            return suite(definition.name, configurationChecks(definition, operations));
        }),
        fixtures: defineMacro(function fixtures() {
            return suite(definition.name, configurationFixtures(definition, operations));
        }),
        properties: defineMacro(function properties() {
            return suite(definition.name, configurationProperties(definition));
        })
    };
}

export function defineConfigTests<const Name extends string>(definition: ConfigDefinition<Name>): ConfigTests {
    return createConfigTests(definition, {
        prepareInventory: prepareInventoryCheck,
        prepareFile: prepareFileCheck,
        prepareFixture: prepareFixtureCheck
    });
}
