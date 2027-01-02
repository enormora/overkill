import type { ConfigFixture, ConfigInput, ConfigProject } from './config-definition.ts';
import { projectText } from './config-project.ts';

export type ConfigTrial = {
    readonly kind: 'fixture';
    readonly fixture: string;
} | { readonly kind: 'generated'; readonly input: ConfigInput; };
export type ConfigSeeds = {
    readonly project: ConfigProject;
    readonly sources: readonly Pick<ConfigFixture<string>, 'source' | 'title'>[];
};
export function trialInput(trial: ConfigTrial, seeds: ConfigSeeds): ConfigInput {
    if (trial.kind === 'generated') {
        return trial.input;
    }
    const seed = seeds.sources.find(function matches(entry) {
        return entry.title === trial.fixture;
    });
    if (seed === undefined) {
        throw new TypeError('The replayed fixture no longer exists.');
    }
    const { source } = seed;
    const code = source.kind === 'inline' ? source.code : projectText(seeds.project, source.filename);
    return { filename: source.filename, code, files: {} };
}
