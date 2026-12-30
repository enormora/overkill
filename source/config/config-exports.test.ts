import { type TestScope, suite, test } from '@overkill-dev/test';

import { createReportingContext } from '../engine/reporting-context.ts';
import {
    defineFixedOutputRenderer,
    defineFixedReporter,
    type FixedDefinedReporter
} from '../test-support/reporter-definition.ts';
import { configFixtureCwd, createSingleConfigModuleLoader } from '../test-support/run-config-module-loader.ts';
import type { DefinedOutputRenderer } from '../packages/engine/engine.entry-point.ts';
import type { LoadedConfig } from './config-loader.ts';
import { ConfigError } from './config-error.ts';

const configFileName = 'overkill.config.js';

type UnbrandedOutputIntent = {
    readonly text: string;
};

function outputRenderer(): DefinedOutputRenderer {
    return defineFixedOutputRenderer({
        render(intent) {
            return `rendered ${intent.text}`;
        }
    });
}

function reporter(): FixedDefinedReporter {
    return defineFixedReporter({
        dispose: null,
        kind: 'real-time',
        name: 'configured-memory',
        onEvent() {
            return undefined;
        },
        onFinish: null,
        sinks: [ { kind: 'memory' } ]
    });
}

async function loadModule(module: unknown): Promise<LoadedConfig> {
    const loadConfig = createSingleConfigModuleLoader(configFileName, module);

    return await loadConfig({ configPath: null, cwd: configFixtureCwd });
}

export const testNode = suite('Configuration exports', [
    test('accepts branded reporter and output renderer values', async function (scope: TestScope) {
        const config = await loadModule({
            config: {
                outputRenderer: outputRenderer(),
                reporters: [ reporter() ]
            }
        });
        const context = createReportingContext({ projectRoot: null });

        scope.require.defined(config.reporters);
        scope.assert.equal(
            config.outputRenderer(context).render({
                annotation: null,
                kind: 'stdout-line',
                role: 'primary',
                text: 'line'
            }),
            'rendered line'
        );
        const configuredReporter = config.reporters[0];
        scope.require.defined(configuredReporter);
        scope.assert.equal(configuredReporter(context).name, 'configured-memory');

        return scope.assert.collect();
    }),
    test('rejects unbranded reporter values', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadModule({
                config: {
                    reporters: [
                        {
                            dispose: null,
                            kind: 'real-time',
                            name: 'unbranded',
                            onEvent() {
                                return undefined;
                            },
                            onFinish: null,
                            sinks: [ { kind: 'memory' } ]
                        }
                    ]
                }
            });
        }, {
            message:
                'Invalid config file "/overkill-project/overkill.config.js": FormattedZodError: Validation failed: at reporters[0]: must be created with defineReporter(...)'
        });

        return scope.assert.collect();
    }),
    test('rejects unbranded output renderer values', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadModule({
                config: {
                    outputRenderer: {
                        render(intent: UnbrandedOutputIntent) {
                            return intent.text;
                        }
                    }
                }
            });
        }, {
            message:
                'Invalid config file "/overkill-project/overkill.config.js": FormattedZodError: Validation failed: at outputRenderer: must be created with defineOutputRenderer(...)'
        });

        return scope.assert.collect();
    }),
    test('rejects config files without a named config export', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadModule({ projectConfig: {} });
        }, {
            type: ConfigError,
            message: 'Config file "/overkill-project/overkill.config.js" must export a named config value.'
        });

        return scope.assert.collect();
    }),
    test('rejects config files with a default export', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadModule({ default: {} });
        }, {
            type: ConfigError,
            message: 'Config file "/overkill-project/overkill.config.js" must not export a default config.'
        });

        return scope.assert.collect();
    }),
    test(
        'rejects config files with named config and default exports',
        async function (scope) {
            await scope.assert.rejects(async function loadInvalidConfig() {
                await loadModule({ config: {}, default: {} });
            }, {
                type: ConfigError,
                message: 'Config file "/overkill-project/overkill.config.js" must not export a default config.'
            });

            return scope.assert.collect();
        }
    ),
    test('rejects config files with extra runtime exports', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadModule({ config: {}, extra: {} });
        }, {
            type: ConfigError,
            message: 'Config file "/overkill-project/overkill.config.js" must only export a named config value.'
        });

        return scope.assert.collect();
    })
]);
