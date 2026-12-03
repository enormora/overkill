import assert from 'node:assert/strict';
import type { Linter, Rule, RuleTester } from 'eslint';
import { verifyRuleSource } from './managed-rule-parser.ts';
import { applyRuleFixes, applyRuleEdits } from './rule-fixes.ts';
import { subjectConfig } from './configuration-selection.ts';
import { checkError, checkSuggestionMessage } from './diagnostic-expectations.ts';

import type { ExampleSource } from './rule-definition.ts';

type InvalidExample = ExampleSource & Readonly<Pick<RuleTester.InvalidTestCase, 'errors' | 'output'>>;
type ActualSuggestion = Readonly<NonNullable<Linter.LintMessage['suggestions']>[number]>;
type Verification = {
    readonly messages: readonly Linter.LintMessage[];
    readonly parse: (code: string) => readonly Linter.LintMessage[];
};

function verify(rule: Rule.RuleModule, value: ExampleSource, config: readonly Linter.Config[]): Verification {
    const options = { filename: value.filename ?? 'rule-test.js', allowInlineConfig: false };
    return {
        messages: verifyRuleSource(value.code, [ ...config, subjectConfig(rule, value.options ?? []) ], options),
        parse(code) {
            return verifyRuleSource(code, config, options);
        }
    };
}

function checkSyntax(code: string, verification: Verification): void {
    assert.ok(
        verification.parse(code).every(function fatal(message) {
            return message.fatal !== true;
        }),
        'A fix produced invalid syntax.'
    );
}

function checkSuggestion(
    rule: Rule.RuleModule,
    input: ExampleSource,
    actual: ActualSuggestion,
    expected: Readonly<RuleTester.SuggestionOutput>
): void {
    checkSuggestionMessage(rule, actual, expected);
    assert.equal(applyRuleEdits(input.code, [ actual.fix ]), expected.output, 'Suggestion output differs.');
}

function checkSuggestions(
    rule: Rule.RuleModule,
    input: ExampleSource,
    actual: Readonly<Linter.LintMessage>,
    expected: Readonly<RuleTester.TestCaseError>
): void {
    const suggestions = actual.suggestions ?? [];
    const wanted = expected.suggestions ?? 0;
    if (typeof wanted === 'number') {
        assert.equal(suggestions.length, wanted, 'Suggestion count differs.');
        return;
    }
    assert.equal(suggestions.length, wanted.length, 'Suggestion count differs.');
    wanted.forEach(function suggestion(value, index) {
        const observed = suggestions[index];
        assert.ok(observed !== undefined);
        checkSuggestion(rule, input, observed, value);
    });
}

function checkDiagnostics(
    rule: Rule.RuleModule,
    input: InvalidExample,
    verification: Verification
): void {
    const expected = input.errors;
    const count = typeof expected === 'number' ? expected : expected.length;
    assert.equal(verification.messages.length, count, 'Diagnostic count differs.');
    if (typeof expected === 'number') {
        return;
    }
    expected.forEach(function diagnostic(value, index) {
        const actual = verification.messages[index];
        assert.ok(actual !== undefined);
        checkError(rule, actual, value);
        if (typeof value === 'object' && !(value instanceof RegExp)) {
            checkSuggestions(rule, input, actual, value);
        }
    });
}

function checkFixes(input: InvalidExample, verification: Verification): void {
    const output = applyRuleFixes(input.code, verification.messages);
    assert.equal(output, input.output ?? input.code, 'Autofix output differs.');
    if (output !== input.code) {
        checkSyntax(output, verification);
    }
    for (const message of verification.messages) {
        const suggestions = message.suggestions ?? [];
        for (const suggestion of suggestions) {
            checkSyntax(applyRuleEdits(input.code, [ suggestion.fix ]), verification);
        }
    }
}

export function executeValidExample(
    rule: Rule.RuleModule,
    input: ExampleSource,
    config: readonly Linter.Config[]
): void {
    assert.equal(verify(rule, input, config).messages.length, 0, 'Expected no diagnostics.');
}

export function executeInvalidExample(
    rule: Rule.RuleModule,
    input: InvalidExample,
    config: readonly Linter.Config[]
): void {
    const verification = verify(rule, input, config);
    checkDiagnostics(rule, input, verification);
    checkFixes(input, verification);
}
