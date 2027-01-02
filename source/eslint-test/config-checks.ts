import assert from 'node:assert/strict';
import type { ConfigFileCheck, ConfigInventory, ConfigProject, ConfigSource } from './config-definition.ts';
import { createEffectiveConfigs, type ResolvedConfig } from './effective-config.ts';
import { catalogRules, checkInventory, declaredRules } from './config-inventory.ts';
import { checkResolvedConfig } from './config-expectations.ts';

type PreparedCheck = () => Promise<void>;

function prepareEffectiveRules(
    project: ConfigProject,
    source: ConfigSource,
    filename: string
): () => Promise<ResolvedConfig['rules']> {
    const effective = createEffectiveConfigs(project, source);
    return async function resolveEffectiveRules() {
        const config = await effective.resolve(filename);
        assert.ok(config !== undefined, 'Inventory target is ignored.');
        return config.rules;
    };
}

export function prepareInventoryCheck(
    project: ConfigProject,
    source: ConfigSource,
    inventory: ConfigInventory<string>
): PreparedCheck {
    const loadedInventory: ConfigInventory<string> = {
        ...inventory,
        catalog: { kind: 'rules', rules: catalogRules(inventory.catalog) }
    };
    if (inventory.target.kind === 'declared') {
        return async function checkDeclaredRules() {
            checkInventory(declaredRules(source), loadedInventory);
        };
    }
    const resolveEffectiveRules = prepareEffectiveRules(project, source, inventory.target.filename);
    return async function checkEffectiveRules() {
        checkInventory(await resolveEffectiveRules(), loadedInventory);
    };
}

export function prepareFileCheck(
    project: ConfigProject,
    source: ConfigSource,
    file: ConfigFileCheck<string>
): PreparedCheck {
    const effective = createEffectiveConfigs(project, source);
    return async function checkFile() {
        const isIgnored = await effective.isIgnored(file.filename);
        if (file.expect.kind === 'ignored') {
            assert.equal(isIgnored, true, 'Expected an ignored file.');
            return;
        }
        assert.equal(isIgnored, false, 'Unexpected ignored file.');
        const config = await effective.resolve(file.filename);
        assert.ok(config !== undefined);
        checkResolvedConfig(config, file.expect);
    };
}
