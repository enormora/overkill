import { suite, table, type TestNode } from '@overkill-dev/test';
import type { Linter } from 'eslint';
import { verifyRuleSource } from '../eslint-test/managed-rule-parser.ts';
import { nativeRule } from '../eslint-test/rule-implementation.ts';
import {
    type AuthoredStatements,
    type AuthoringLayers,
    caseLayers,
    checkLayers,
    reachingBindings,
    trialLayers,
    trialStepLayers,
    unrelatedBindings
} from '../test-support/authoring-layers.ts';
import { overkillPlugin } from '../packages/eslint-plugin/eslint-plugin.entry-point.ts';

type RuleName = keyof typeof overkillPlugin.rules;
type ModuleRule = 'consistent-run-if-main' | 'no-reexported-test-node' | 'prefer-table';
type BodyRule = Exclude<RuleName, ModuleRule>;
type Subject = 'check' | 'completion' | 'scope' | 'state';
type Violation = { readonly subject: Subject; readonly statements: AuthoredStatements; };
type AcceptanceCase = { readonly form: string; readonly violates: readonly string[]; readonly code: string; };
type Sources = Readonly<Record<string, string>>;
type ModuleSources = { readonly reported: Sources; readonly quiet: Sources; };

const violations: Readonly<Record<BodyRule, Violation>> = {
    'no-conditional-assertions': {
        subject: 'completion',
        statements(checks) {
            return `if (ready) { ${checks}.defined(load()); }`;
        }
    },
    'no-constant-actual-assert': {
        subject: 'check',
        statements(checks) {
            return `${checks}.equal(200, load());`;
        }
    },
    'no-duplicate-assertions': {
        subject: 'check',
        statements(checks) {
            return `const value = load(); ${checks}.true(value); ${checks}.true(value);`;
        }
    },
    'no-loose-assertions': {
        subject: 'check',
        statements(checks) {
            return `${checks}.includes(load(), 'ready');`;
        }
    },
    'no-scope-escape': {
        subject: 'scope',
        statements(checks) {
            return `consume(${checks});`;
        }
    },
    'no-self-comparison': {
        subject: 'check',
        statements(checks) {
            return `const value = load(); ${checks}.equal(value, value);`;
        }
    },
    'no-setup-in-error-assertion': {
        subject: 'check',
        statements(checks) {
            return `${checks}.throws(() => { prepare(); parse(); }, { message: 'invalid' });`;
        }
    },
    'no-shared-mutable-test-state': {
        subject: 'state',
        statements() {
            return 'shared.count++;';
        }
    },
    'no-single-use-trivial-assertion': {
        subject: 'scope',
        statements(checks) {
            return `const isOk = defineCompositeAssertion({
        name: 'ok', assert: (check, status) => check.equal(status, 200)
    });
    ${checks}(isOk, load());`;
        }
    },
    'prefer-semantic-assertions': {
        subject: 'check',
        statements(checks) {
            return `${checks}.true(load() === 200);`;
        }
    }
};

const ordinaryCode: Sources = {
    'typical case': `import { test } from '@overkill-dev/test';
export const testNode = test('loads an account', async ({ assert, require }) => {
    const account = await loadAccount();
    require.defined(account);
    assert.equal(account.status, 'active');
    assert.equal(account.visits, 1);
    await account.visit();
    assert.equal(account.visits, 2);
    return assert.collect();
});`,
    'local mutable state': `import { test } from '@overkill-dev/test';
export const testNode = test('counts calls', ({ assert }) => {
    let calls = 0;
    const seen = new Map();
    run((name) => { calls++; seen.set(name, calls); });
    assert.equal(calls, 1);
    assert.deepEqual([ ...seen.keys() ], [ 'first' ]);
    return assert.collect();
});`,
    'table over shared read-only data': `import { table } from '@overkill-dev/test';
const limits = Object.freeze({ maximum: 3 });
export const testNode = table({
    title: 'limits', cases: [ 1, 2 ], caseTitle: String,
    test({ assert, parameters }) {
        assert.lessThan(parameters, limits.maximum);
        return assert.collect();
    }
});`,
    'resource handles': `import { test } from '@overkill-dev/test';
import { withResource } from '@overkill-dev/test/resources';
export const testNode = test('stores a value', withResource(cache, async ({ assert, resources }) => {
    resources.cache.limit = 1;
    await fill(resources.cache);
    assert.equal(await resources.cache.read('key'), 'value');
    return assert.collect();
}));`,
    'error checks': `import { test } from '@overkill-dev/test';
export const testNode = test('rejects malformed input', async ({ assert }) => {
    const input = await loadInput();
    assert.throws(() => parse(normalize(input)), { message: 'invalid' });
    await assert.rejects(async () => {
        const result = await parseLater(input);
        return result;
    }, { message: 'invalid' });
    return assert.collect();
});`,
    'proven iteration and cleanup': `import { test } from '@overkill-dev/test';
export const testNode = test('doubles each number', ({ assert }) => {
    const session = open();
    try {
        for (const value of [ 1, 2 ]) { assert.equal(session.double(value), value + value); }
    } finally {
        session.close();
    }
    return assert.collect();
});`,
    'branching reusable assertion': `import { defineCompositeAssertion } from '@overkill-dev/assert';
import { test } from '@overkill-dev/test';
const isComplete = defineCompositeAssertion({ name: 'complete', assert(check, response) {
    return response.kind === 'failed' ?
        check.equal(response.error, null) :
        check.group([ check.equal(response.status, 200), check.defined(response.body) ]);
} });
export const testNode = test('completes', (scope) => {
    scope.assert(isComplete, load());
    return scope.assert.collect();
});`,
    'checks without an equivalent built-in': `import { test } from '@overkill-dev/test';
export const testNode = test('compares numbers', ({ assert }) => {
    const value = load();
    assert.true(value === 0);
    assert.true(Number.isNaN(value));
    assert.true(isReady() && value > 1);
    return assert.collect();
});`,
    'composed suites': `import { suite, test } from '@overkill-dev/test';
import { testNode as accounts } from './accounts.test.js';
export const testNode = suite('service', [
    accounts,
    test('starts', ({ assert }) => { assert.equal(start(), 'started'); return assert.collect(); }),
    test('stops', ({ assert }) => { assert.equal(stop(), 'stopped'); return assert.collect(); })
]);`,
    'property trials': `import { test } from '@overkill-dev/test';
import { property, withProperties } from '@overkill-dev/test/property';
export const sorted = property({ title: 'sorts', generator, test(values, sample) {
    const copy = [ ...values ];
    copy.sort();
    sample.assert.deepEqual(sort(values), copy);
    return sample.assert.collect();
} });
export const testNode = test('visits trials', withProperties(async (scope) => {
    let trials = 0;
    await scope.forall(generator, (value, sample) => {
        trials++;
        sample.assert.defined(value);
        return sample.assert.collect();
    });
    scope.assert.equal(trials, expectedTrials());
    return scope.assert.collect();
}));`,
    'model with branching steps': `import { test } from '@overkill-dev/test';
import { withProperties } from '@overkill-dev/test/property';
import { modelScenario } from '@overkill-dev/model';
export const testNode = test('matches its model', withProperties(async (scope) => {
    let operations = 0;
    await scope.forall(modelScenario({
        initial, commands, transition,
        create(sample) {
            const queue = open();
            if (queue.persistent) { sample.assert.defined(queue.location); }
            sample.cleanup(() => queue.close());
            return queue;
        },
        run(operation, queue, sample) {
            operations++;
            if (operation.kind === 'take') { sample.assert.equal(queue.take(), operation.expected); }
        },
        check(state, queue, sample) { sample.assert.equal(queue.size, state.length); }
    }));
    scope.assert.greaterThan(operations, 0);
    return scope.assert.collect();
}));`,
    'relation and differential properties': `import { property, relation } from '@overkill-dev/property';
import { differential } from '@overkill-dev/differential';
import { linearizability } from '@overkill-dev/linearizability';
export const related = property({ title: 'ignores order', generator, test: relation({
    transform: (values) => values.toReversed(),
    run: (values) => sort(values),
    check({ original, transformed }, sample) {
        sample.assert.deepEqual(original.output, transformed.output);
        return sample.assert.collect();
    }
}) });
export const compared = property({ title: 'agrees', generator, test: differential({
    implementations: [ { name: 'first', run(input, signal) { return first(input, signal); } }, second ],
    check([ left, right ], sample) {
        sample.assert.deepEqual(left.outcome, right.outcome);
        return sample.assert.collect();
    }
}) });
export const testNode = property({ title: 'is linearizable', generator, test: linearizability({
    model,
    create: () => new Map(),
    run(operation, store, signal) { return apply(operation, store, signal); }
}) });`
};

function repeatedCases(author: string): string {
    return `${author}('one', ({ assert }) => { assert.equal(1 + 1, 2); return assert.collect(); }),
    ${author}('two', ({ assert }) => { assert.equal(2 + 1, 3); return assert.collect(); })`;
}

const engineCases = `createTestCase({
        title: 'one', annotations: {}, controls: {}, definitionLocations: [ unknownSourceLocation ],
        body({ assert }) { assert.equal(1 + 1, 2); return assert.collect(); }
    }),
    createTestCase({
        title: 'two', annotations: {}, controls: {}, definitionLocations: [ unknownSourceLocation ],
        body({ assert }) { assert.equal(2 + 1, 3); return assert.collect(); }
    })`;

const repeatedSiblings: Sources = {
    'suite in a macro': `import { defineMacro, suite, test } from '@overkill-dev/test';
export const macro = defineMacro(() => suite('numbers', [ ${repeatedCases('test')} ]));`,
    'namespace import': `import * as authoring from '@overkill-dev/test';
export const fragment = authoring.suite('numbers', [ ${repeatedCases('authoring.test')} ]);`,
    'bench import': `import { suite, test } from '@overkill-dev/test/bench';
export const fragment = suite('numbers', [ ${repeatedCases('test')} ]);`,
    'aliased authors': `import { suite, test } from '@overkill-dev/test';
const { author } = { author: test };
const group = suite;
export const fragment = group('numbers', [ ${repeatedCases('author')} ]);`,
    'imported engine suite factory':
        `import { createSuite, createTestCase, unknownSourceLocation } from '@overkill-dev/engine';
export const fragment = createSuite({
    title: 'numbers', annotations: {}, controls: {}, definitionLocations: [ unknownSourceLocation ],
    children: [ ${engineCases} ]
});`,
    'imported engine root factory':
        `import { createRoot, createTestCase, unknownSourceLocation } from '@overkill-dev/engine';
export const testNode = createRoot({
    title: 'numbers', annotations: {}, controls: {}, children: [ ${engineCases} ]
});`
};

const distinctSiblings: Sources = {
    'shadowed suite': `import { suite, test } from '@overkill-dev/test';
{ const suite = unrelated; suite('numbers', [ ${repeatedCases('test')} ]); }`,
    'unrelated test module': `import { suite } from '@overkill-dev/test';
import { test } from 'node:test';
suite('numbers', [ ${repeatedCases('test')} ]);`
};

const moduleSources: Readonly<Record<ModuleRule, ModuleSources>> = {
    'consistent-run-if-main': {
        reported: {
            'test package import': `import { runIfMain } from '@overkill-dev/test';
await runIfMain(import.meta, testNode);`,
            'namespace import': `import * as runner from '@overkill-dev/run';
const { runIfMain: start } = runner;
await start(import.meta, testNode);`
        },
        quiet: {
            'shadowed helper': `import { runIfMain } from '@overkill-dev/test';
{ const runIfMain = unrelated; runIfMain(import.meta, testNode); }`
        }
    },
    'no-reexported-test-node': {
        reported: {
            'namespace holder': `import * as catalog from './catalog.js';
const holder = { root: catalog.testNode };
export const testNode = holder.root;`
        },
        quiet: {
            'overwritten holder': `import { testNode as existing } from './catalog.js';
import { suite } from '@overkill-dev/test';
const holder = { root: existing };
holder.root = suite('local', []);
export const testNode = holder.root;`
        }
    },
    'prefer-table': { reported: repeatedSiblings, quiet: distinctSiblings }
};

const config: Linter.Config = {
    plugins: {
        overkill: {
            rules: Object.fromEntries(
                Object.entries(overkillPlugin.rules).map(function adaptRule([ name, rule ]) {
                    return [ name, nativeRule(rule) ];
                })
            )
        }
    },
    rules: Object.fromEntries(
        Object.keys(overkillPlugin.rules).map(function enableRule(name) {
            return [ `overkill/${name}`, name === 'consistent-run-if-main' ? [ 'error', 'never' ] : 'error' ];
        })
    )
};

function reportedBy(code: string): readonly string[] {
    return verifyRuleSource(code, [ config ], { filename: 'example.js' }).map(function describe({ ruleId, message }) {
        return ruleId ?? message;
    });
}

function violationsOf(subjects: readonly Subject[]): readonly (readonly [string, Violation])[] {
    return Object.entries(violations).filter(function concerns([ , { subject } ]) {
        return subjects.includes(subject);
    });
}

function applyLayers(layers: AuthoringLayers, applied: ReturnType<typeof violationsOf>): Sources {
    return Object.fromEntries(
        Object.entries(layers).map(function applyLayer([ form, { imports, author } ]) {
            const authored = applied.map(function violate([ , { statements } ]) {
                return `{\n${author(statements)}\n}`;
            });
            const setup =
                "import { defineCompositeAssertion } from '@overkill-dev/assert';\nconst shared = { count: 0 };";
            return [ form, [ imports, setup, ...authored ].join('\n') ];
        })
    );
}

function acceptanceCases(sources: Sources, violates: readonly string[]): readonly AcceptanceCase[] {
    return Object.entries(sources).map(function acceptForm([ form, code ]) {
        return { form, violates, code };
    });
}

function reportedCases(layers: AuthoringLayers, subjects: readonly Subject[]): readonly AcceptanceCase[] {
    const applied = violationsOf(subjects);
    const violates = applied.map(function identify([ rule ]) {
        return `overkill/${rule}`;
    });
    return acceptanceCases(applyLayers(layers, applied), violates);
}

function reportsExactly(title: string, cases: readonly AcceptanceCase[]): TestNode {
    return table({
        title,
        cases,
        caseTitle({ form }) {
            return form;
        },
        test({ assert, parameters }) {
            assert.deepEqual(reportedBy(parameters.code), parameters.violates);
            return assert.collect();
        }
    });
}

const moduleSuites = Object.entries(moduleSources).map(function defineModuleSuite([ rule, { reported, quiet } ]) {
    return reportsExactly(`applies ${rule} to module-level authoring`, [
        ...acceptanceCases(reported, [ `overkill/${rule}` ]),
        ...acceptanceCases(quiet, [])
    ]);
});

const unrelatedSources = applyLayers(unrelatedBindings, violationsOf([ 'check', 'completion', 'scope' ]));

export const testNode = suite('static authoring acceptance', [
    reportsExactly(
        'reports every violation in each case and trial layer',
        reportedCases({ ...caseLayers, ...trialLayers }, [ 'check', 'completion', 'scope', 'state' ])
    ),
    reportsExactly(
        'reports violations other than skipped checks in trial steps',
        reportedCases(trialStepLayers, [ 'check', 'scope', 'state' ])
    ),
    reportsExactly('reports check violations in assertion definitions', reportedCases(checkLayers, [ 'check' ])),
    reportsExactly(
        'follows bindings that reach the injected scope',
        reportedCases(reachingBindings, [ 'check', 'completion', 'scope' ])
    ),
    reportsExactly(
        'ignores bindings that do not reach the injected scope',
        acceptanceCases(unrelatedSources, [])
    ),
    ...moduleSuites,
    reportsExactly('accepts ordinary test code', acceptanceCases(ordinaryCode, []))
]);
