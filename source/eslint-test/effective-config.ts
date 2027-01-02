import { ESLint } from 'eslint';
import { z } from 'zod';
import type { ConfigProject, ConfigSource } from './config-definition.ts';
import { projectPath, projectRoot } from './config-project.ts';
import { retainLoadedCoreRules } from './core-rules.ts';
import { loadConfiguredRules } from './plugin-rules.ts';

const resolvedConfigSchema = z.object({
    rules: z.record(z.string(), z.unknown()).default({}),
    languageOptions: z.record(z.string(), z.unknown()).default({}),
    settings: z.record(z.string(), z.unknown()).default({})
});
export type ResolvedConfig = Readonly<z.infer<typeof resolvedConfigSchema>>;
export type EffectiveConfigs = {
    readonly isIgnored: (filename: string) => Promise<boolean>;
    readonly resolve: (filename: string) => Promise<ResolvedConfig | undefined>;
};

export function createEffectiveConfigs(project: ConfigProject, configs: ConfigSource): EffectiveConfigs {
    retainLoadedCoreRules();
    const root = projectRoot(project);
    const engine = new ESLint({
        cwd: root,
        overrideConfigFile: true,
        overrideConfig: Array.from(loadConfiguredRules(configs)),
        cache: false
    });
    return {
        async isIgnored(filename) {
            return await engine.isPathIgnored(projectPath(root, filename));
        },
        async resolve(filename) {
            const value: unknown = await engine.calculateConfigForFile(projectPath(root, filename));
            return value === undefined ? undefined : resolvedConfigSchema.parse(value);
        }
    };
}
