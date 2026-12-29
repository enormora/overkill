import { declareFactoryPlugin, PluginKind } from '@stryker-mutator/api/plugin';
import { installNodePlatform } from '../../platform/install-node-platform.ts';
import { createOverkillTestRunner } from './overkill-test-runner.ts';

installNodePlatform();

export { strykerValidationSchema } from './runner-options.ts';

export const strykerPlugins = [
    declareFactoryPlugin(PluginKind.TestRunner, 'overkill', createOverkillTestRunner)
];
