import assert from 'node:assert/strict';
import type { AssertionResult, TestScope } from '../packages/engine/engine.entry-point.ts';
import type {
    ConfigFixture,
    ConfigFixtureExpectation,
    ConfigObservation,
    ConfigProject,
    ConfigSource
} from './config-definition.ts';
import { projectText } from './config-project.ts';
import {
    collectConfigObservation,
    createConfigExecution,
    lintConfigSource,
    stableObservation,
    type ConfigExecution
} from './config-execution.ts';
import { fatalDiagnostics } from './diagnostic-expectations.ts';
import { checkConfigDiagnostics } from './config-expectations.ts';

async function customFixtureResult(
    expected: Extract<ConfigFixtureExpectation, { readonly kind: 'custom'; }>,
    observation: ConfigObservation,
    scope: TestScope
): Promise<AssertionResult> {
    const result = await expected.check(observation, scope);
    assert.notEqual(result, undefined, 'Custom checks must return an assertion result.');
    assert.notEqual(result, null, 'Custom checks must return an assertion result.');
    return result;
}

function checkFixtureObservation(
    execution: ConfigExecution,
    observation: ConfigObservation,
    expected: Exclude<ConfigFixtureExpectation, { readonly kind: 'custom'; }>
): void {
    checkConfigDiagnostics(observation.messages, expected.diagnostics);
    if (expected.kind === 'fix') {
        const output = expected.output.kind === 'text'
            ? expected.output.text
            : projectText(execution.project, expected.output.filename);
        assert.deepEqual(fatalDiagnostics(observation.fixedMessages), [], 'Autofix produced a parser failure.');
        assert.equal(observation.output, output, 'Autofix output differs.');
    }
}

export function prepareFixtureCheck(
    project: ConfigProject,
    configs: ConfigSource,
    fixture: ConfigFixture<string>
): (scope: TestScope) => Promise<AssertionResult | null> {
    const execution = createConfigExecution(project, configs);
    const { expect, source } = fixture;
    return async function checkFixture(scope) {
        const code = source.kind === 'inline' ? source.code : projectText(project, source.filename);
        const observation = collectConfigObservation(
            execution,
            { filename: source.filename, code, files: {} },
            expect.kind !== 'lint',
            lintConfigSource
        );
        if (expect.kind === 'custom') {
            return await customFixtureResult(expect, stableObservation(observation, execution.root), scope);
        }
        checkFixtureObservation(execution, observation, expect);
        return null;
    };
}
