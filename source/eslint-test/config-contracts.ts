import assert from 'node:assert/strict';
import type { Linter } from 'eslint';
import type { ConfigContract, ConfigInput, ConfigObservation } from './config-definition.ts';
import {
    lacksMatchingConfig,
    lintConfigSource,
    collectConfigObservation,
    runConfigSource,
    type ConfigSourceLint,
    type ConfigExecution
} from './config-execution.ts';
import { fatalDiagnostics } from './diagnostic-expectations.ts';
import { applyRuleEdits } from './rule-fixes.ts';
import { projectFailure } from './config-errors.ts';

function assertParserSetup(fatal: readonly Linter.LintMessage[]): void {
    for (const message of fatal) {
        assert.ok(Number.isFinite(message.line) && message.line > 0, `Parser setup failed: ${message.message}`);
    }
}

export function acceptsConfigInput(execution: ConfigExecution, input: ConfigInput): boolean {
    const parsed = runConfigSource(execution, input, 'parse');
    const fatal = fatalDiagnostics(parsed.messages);
    assertParserSetup(fatal);
    return fatal.length === 0 && !lacksMatchingConfig(parsed.messages);
}

function assertSyntax(execution: ConfigExecution, input: ConfigInput, lint: ConfigSourceLint): void {
    const parsed = lint(execution, input, 'parse');
    assert.deepEqual(fatalDiagnostics(parsed.messages), [], 'An edit produced invalid syntax.');
}

function checkFixes(
    execution: ConfigExecution,
    input: ConfigInput,
    observation: ConfigObservation,
    lint: ConfigSourceLint
): void {
    if (observation.output !== input.code) {
        assertSyntax(execution, { ...input, code: observation.output }, lint);
    }
}

function stableFixes(
    execution: ConfigExecution,
    input: ConfigInput,
    maxRounds: number,
    lint: ConfigSourceLint
): void {
    let { code } = input;
    for (let round = 0; round < maxRounds; round += 1) {
        const fixed = lint(execution, { ...input, code }, 'fix');
        if (
            fixed.output === code && fixed.messages.every(function noFix(message) {
                return message.fix === undefined;
            })
        ) {
            return;
        }
        assertSyntax(execution, { ...input, code: fixed.output }, lint);
        code = fixed.output;
    }
    throw new Error(`Autofixes did not stabilize within ${maxRounds} complete ESLint fix runs.`);
}

function checkSuggestions(
    execution: ConfigExecution,
    input: ConfigInput,
    observation: ConfigObservation,
    lint: ConfigSourceLint
): void {
    for (const message of observation.messages) {
        const suggestions = message.suggestions ?? [];
        for (const suggestion of suggestions) {
            assertSyntax(execution, { ...input, code: applyRuleEdits(input.code, [ suggestion.fix ]) }, lint);
        }
    }
}

function observeContract(
    execution: ConfigExecution,
    input: ConfigInput,
    contract: ConfigContract,
    lint: ConfigSourceLint
): ConfigObservation {
    const observation = collectConfigObservation(
        execution,
        input,
        [ 'fix-syntax', 'fix-stability', 'repeatability' ].includes(contract.kind),
        lint
    );
    const fatal = fatalDiagnostics(observation.messages);
    assertParserSetup(fatal);
    assert.deepEqual(fatal, [], 'Unexpected parser failure.');
    if (contract.kind === 'fix-syntax') {
        checkFixes(execution, input, observation, lint);
    } else if (contract.kind === 'suggestion-syntax') {
        checkSuggestions(execution, input, observation, lint);
    } else if (contract.kind === 'fix-stability') {
        stableFixes(execution, input, contract.maxRounds, lint);
    }
    return observation;
}

export type ContractBackend = { readonly lint: ConfigSourceLint; readonly signal: AbortSignal; };

export function evaluateConfigContract(
    execution: ConfigExecution,
    input: ConfigInput,
    contract: ConfigContract,
    backend: ContractBackend
): ConfigObservation {
    try {
        return observeContract(execution, input, contract, backend.lint);
    } catch (error) {
        throw projectFailure(error, execution.root, backend.signal);
    }
}

export function checkConfigContract(
    execution: ConfigExecution,
    input: ConfigInput,
    contract: ConfigContract,
    signal: AbortSignal
): ConfigObservation {
    return evaluateConfigContract(execution, input, contract, { lint: lintConfigSource, signal });
}
