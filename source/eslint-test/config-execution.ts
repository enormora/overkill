import assert from 'node:assert/strict';
import { Linter } from 'eslint';
import type { ConfigInput, ConfigObservation, ConfigProject, ConfigSource } from './config-definition.ts';
import { projectPath, projectRoot, trialFiles } from './config-project.ts';
import { retainLoadedCoreRules } from './core-rules.ts';
import { loadConfiguredRules } from './plugin-rules.ts';
import { bindSyntaxParsers, bindTypedParsers } from './typescript-parser-binding.ts';
import { readTypeScriptProject } from './typescript-config-project.ts';

export type ConfigExecution = {
    readonly project: ConfigProject;
    readonly root: string;
    readonly configs: readonly Linter.Config[];
    readonly syntaxConfigs: readonly Linter.Config[];
    readonly unparsedConfigs: readonly Linter.Config[];
};
export type ConfigLintMode = 'fix' | 'lint' | 'parse';
export type ConfigSourceResult = { readonly output: string; readonly messages: readonly Linter.LintMessage[]; };
export type ConfigSourceLint = (
    execution: ConfigExecution,
    input: ConfigInput,
    mode: ConfigLintMode
) => ConfigSourceResult;

function withoutLanguageOptions(config: Linter.Config): Linter.Config {
    return config.languageOptions === undefined ? config : { ...config, languageOptions: {} };
}

export function createConfigExecution(project: ConfigProject, configs: ConfigSource): ConfigExecution {
    retainLoadedCoreRules();
    const loadedConfigs = loadConfiguredRules(configs);
    return {
        project,
        root: projectRoot(project),
        configs: bindTypedParsers(loadedConfigs, project),
        syntaxConfigs: bindSyntaxParsers(loadedConfigs, project),
        unparsedConfigs: loadedConfigs.map(withoutLanguageOptions)
    };
}

function rejectAllRules(): boolean {
    return false;
}

function acceptAllRules(): boolean {
    return true;
}

export function lacksMatchingConfig(messages: readonly Linter.LintMessage[]): boolean {
    return messages.some(function reportsMissingConfig(message) {
        return message.ruleId === null && message.line === 0 &&
            message.message.startsWith('No matching configuration found for ');
    });
}

function hasMatchingConfig(execution: ConfigExecution, filename: string): boolean {
    const linter = new Linter({ cwd: execution.root });
    const options = { filename, ruleFilter: rejectAllRules };
    return !lacksMatchingConfig(linter.verify('', Array.from(execution.unparsedConfigs), options));
}

function createFixingLinter(root: string): Linter {
    const options = {
        cwd: root,
        warningService: {
            emitCircularFixesWarning() {
                return undefined;
            }
        }
    };
    return new Linter(options);
}

function verifySource(execution: ConfigExecution, input: ConfigInput, mode: ConfigLintMode): ConfigSourceResult {
    const linter = createFixingLinter(execution.root);
    const options = {
        filename: projectPath(execution.root, input.filename),
        fix: mode === 'fix',
        ruleFilter: mode === 'parse' ? rejectAllRules : acceptAllRules,
        filterCodeBlock(filename: string) {
            return hasMatchingConfig(execution, filename);
        }
    };
    const configs = mode === 'parse' ? execution.syntaxConfigs : execution.configs;
    return linter.verifyAndFix(input.code, Array.from(configs), options);
}

export function runConfigSource(
    execution: ConfigExecution,
    input: ConfigInput,
    mode: ConfigLintMode
): ConfigSourceResult {
    const files = trialFiles(execution.project, input);
    if (mode === 'parse' || execution.project.kind === 'virtual') {
        return verifySource(execution, input, mode);
    }
    return readTypeScriptProject(execution.project).withFiles(files, function verify() {
        return verifySource(execution, input, mode);
    });
}

export function lintConfigSource(
    execution: ConfigExecution,
    input: ConfigInput,
    mode: ConfigLintMode
): ConfigSourceResult {
    const result = runConfigSource(execution, input, mode);
    assert.equal(lacksMatchingConfig(result.messages), false, `Unexpected ignored file: ${input.filename}`);
    return result;
}

function offersFixes(messages: readonly Linter.LintMessage[]): boolean {
    return messages.some(function offersFix(message) {
        return message.fix !== undefined;
    });
}

export function collectConfigObservation(
    execution: ConfigExecution,
    input: ConfigInput,
    fixing: boolean,
    lint: ConfigSourceLint
): ConfigObservation {
    const linted = lint(execution, input, 'lint');
    const fixed = fixing && offersFixes(linted.messages) ? lint(execution, input, 'fix') : linted;
    return {
        filename: input.filename,
        code: input.code,
        output: fixed.output,
        messages: linted.messages,
        fixedMessages: fixed.messages
    };
}

export function stableObservation(observation: ConfigObservation, root: string): ConfigObservation {
    function normalize(message: Linter.LintMessage): Linter.LintMessage {
        return { ...message, message: message.message.replaceAll(root, '<project>') };
    }
    return {
        ...observation,
        messages: observation.messages.map(normalize),
        fixedMessages: observation.fixedMessages.map(normalize)
    };
}
