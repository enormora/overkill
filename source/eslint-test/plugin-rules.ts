import type { ESLint, Linter } from 'eslint';

type PluginRules = NonNullable<ESLint.Plugin['rules']>;

function configuredRuleNames(configs: readonly Linter.Config[]): ReadonlySet<string> {
    return new Set(configs.flatMap(function listRuleNames(config) {
        return Object.keys(config.rules ?? {}).map(function removeNamespace(ruleId) {
            return ruleId.slice(ruleId.lastIndexOf('/') + 1);
        });
    }));
}

function loadNamedRules(rules: PluginRules, names: ReadonlySet<string>): PluginRules {
    const descriptors = Object.entries(Object.getOwnPropertyDescriptors(rules));
    return Object.defineProperties(
        {},
        Object.fromEntries(descriptors.map(function loadRule([ name, descriptor ]) {
            return [ name, names.has(name) ? { enumerable: true, value: rules[name] } : descriptor ];
        }))
    );
}

export function loadConfiguredRules(configs: readonly Linter.Config[]): readonly Linter.Config[] {
    const names = configuredRuleNames(configs);
    const loadedPlugins = new Map<ESLint.Plugin, ESLint.Plugin>();

    function loadPlugin(plugin: ESLint.Plugin): ESLint.Plugin {
        const loaded = loadedPlugins.get(plugin) ??
            (plugin.rules === undefined ? plugin : { ...plugin, rules: loadNamedRules(plugin.rules, names) });
        loadedPlugins.set(plugin, loaded);
        return loaded;
    }

    return configs.map(function loadPlugins(config) {
        if (config.plugins === undefined) {
            return config;
        }
        const plugins = Object.entries(config.plugins).map(
            function loadEntry([ namespace, plugin ]): readonly [string, ESLint.Plugin] {
                return [ namespace, loadPlugin(plugin) ];
            }
        );
        return { ...config, plugins: Object.fromEntries(plugins) };
    });
}
