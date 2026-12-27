import { suite, table } from '@overkill-dev/test';
import { verifyRuleSource } from '../eslint-test/managed-rule-parser.ts';
import { nativeRule } from '../eslint-test/rule-implementation.ts';
import { overkillPlugin } from '../packages/eslint-plugin/eslint-plugin.entry-point.ts';
import { type EngineCaseBody, executeEngineCase } from '../test-support/create-test-engine.ts';

type Operand = 'actual' | 'expected';
type Operands = Readonly<Record<Operand, unknown>>;
type ReadOperand = (operand: Operand) => unknown;
type Check = (scope: Parameters<EngineCaseBody>[0], read: ReadOperand) => void;
type Suggestion = { readonly check: string; readonly original: Check; readonly replacement: Check; };
type Observation = { readonly verdict: readonly string[]; readonly reads: readonly Operand[]; };

const suggestions: Readonly<Record<string, Suggestion>> = {
    'same value': {
        check: 'equal',
        original({ assert }, read) {
            assert.true(Object.is(read('actual'), read('expected')));
        },
        replacement({ assert }, read) {
            assert.equal(read('actual'), read('expected'));
        }
    },
    'different values': {
        check: 'notEqual',
        original({ assert }, read) {
            assert.false(Object.is(read('actual'), read('expected')));
        },
        replacement({ assert }, read) {
            assert.notEqual(read('actual'), read('expected'));
        }
    },
    'identical number': {
        check: 'equal',
        original({ assert }, read) {
            assert.true(read('actual') === 200);
        },
        replacement({ assert }, read) {
            assert.equal(read('actual'), 200);
        }
    },
    'identical number with a message': {
        check: 'equal',
        original({ assert }, read) {
            assert.true(read('actual') === 200, { message: 'status' });
        },
        replacement({ assert }, read) {
            assert.equal(read('actual'), 200, { message: 'status' });
        }
    },
    'negated string difference': {
        check: 'equal',
        original({ assert }, read) {
            assert.false(read('actual') !== 'ready');
        },
        replacement({ assert }, read) {
            assert.equal(read('actual'), 'ready');
        }
    },
    'negated number identity': {
        check: 'notEqual',
        original({ assert }, read) {
            assert.equal(read('actual') === 200, false);
        },
        replacement({ assert }, read) {
            assert.notEqual(read('actual'), 200);
        }
    },
    'identical to null': {
        check: 'null',
        original({ assert }, read) {
            assert.true(read('actual') === null);
        },
        replacement({ assert }, read) {
            assert.null(read('actual'));
        }
    },
    'negated null identity': {
        check: 'notNull',
        original({ assert }, read) {
            assert.false(read('actual') === null);
        },
        replacement({ assert }, read) {
            assert.notNull(read('actual'));
        }
    },
    'identical to undefined': {
        check: 'undefined',
        original({ assert }, read) {
            assert.true(read('actual') === undefined);
        },
        replacement({ assert }, read) {
            assert.undefined(read('actual'));
        }
    },
    'not identical to undefined': {
        check: 'notEqual',
        original({ assert }, read) {
            assert.true(read('actual') !== undefined);
        },
        replacement({ assert }, read) {
            assert.notEqual(read('actual'), undefined);
        }
    },
    'text containment': {
        check: 'includes',
        original({ assert }, read) {
            assert.true(`status ${String(read('actual'))}`.includes('ready'));
        },
        replacement({ assert }, read) {
            assert.includes(`status ${String(read('actual'))}`, 'ready');
        }
    },
    'text prefix': {
        check: 'startsWith',
        original({ assert }, read) {
            assert.true(`${String(read('actual'))} status`.startsWith('ready'));
        },
        replacement({ assert }, read) {
            assert.startsWith(`${String(read('actual'))} status`, 'ready');
        }
    },
    'text suffix': {
        check: 'endsWith',
        original({ assert }, read) {
            assert.true(`status ${String(read('actual'))}`.endsWith('ready'));
        },
        replacement({ assert }, read) {
            assert.endsWith(`status ${String(read('actual'))}`, 'ready');
        }
    },
    'pattern match': {
        check: 'match',
        original({ assert }, read) {
            const status = `status ${String(read('actual'))}`;
            assert.true(/\bready/u.test(status));
        },
        replacement({ assert }, read) {
            const status = `status ${String(read('actual'))}`;
            assert.match(status, /\bready/u);
        }
    },
    'negated pattern match': {
        check: 'notMatch',
        original({ assert }, read) {
            const status = `status ${String(read('actual'))}`;
            assert.false(/\bready/u.test(status));
        },
        replacement({ assert }, read) {
            const status = `status ${String(read('actual'))}`;
            assert.notMatch(status, /\bready/u);
        }
    },
    'no characters': {
        check: 'empty',
        original({ assert }, read) {
            assert.true(`${String(read('actual'))}${String(read('expected'))}`.length === 0);
        },
        replacement({ assert }, read) {
            assert.empty(`${String(read('actual'))}${String(read('expected'))}`);
        }
    },
    'some characters': {
        check: 'notEmpty',
        original({ assert }, read) {
            assert.false(`${String(read('actual'))}${String(read('expected'))}`.length === 0);
        },
        replacement({ assert }, read) {
            assert.notEmpty(`${String(read('actual'))}${String(read('expected'))}`);
        }
    },
    'item count': {
        check: 'length',
        original({ assert }, read) {
            assert.true([ read('actual'), read('expected') ].length === 2);
        },
        replacement({ assert }, read) {
            assert.length([ read('actual'), read('expected') ], 2);
        }
    },
    'finite number': {
        check: 'number',
        original({ assert }, read) {
            assert.true(Number.isFinite(read('actual')));
        },
        replacement({ assert }, read) {
            assert.number(read('actual'));
        }
    },
    'string type': {
        check: 'string',
        original({ assert }, read) {
            assert.true(typeof read('actual') === 'string');
        },
        replacement({ assert }, read) {
            assert.string(read('actual'));
        }
    },
    'boolean type': {
        check: 'boolean',
        original({ assert }, read) {
            assert.equal(typeof read('actual') === 'boolean', true);
        },
        replacement({ assert }, read) {
            assert.boolean(read('actual'));
        }
    },
    'negated function type difference': {
        check: 'function',
        original({ assert }, read) {
            assert.false(typeof read('actual') !== 'function');
        },
        replacement({ assert }, read) {
            assert.function(read('actual'));
        }
    }
};

function identity(value: unknown): unknown {
    return value;
}

const values = [
    0,
    200,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '',
    'ready',
    null,
    undefined,
    true,
    Symbol('ready'),
    [],
    identity,
    new Object(200),
    new Object('ready')
];

const operandPairs: readonly Operands[] = [
    ...values.map(function pairWithItself(value) {
        return { actual: value, expected: value };
    }),
    { actual: 0, expected: -0 },
    { actual: -0, expected: 0 },
    { actual: 200, expected: '200' },
    { actual: [], expected: [] }
];

function reportedChecks(check: Check): readonly string[] {
    const code = `import { test } from '@overkill-dev/test';\ntest('case', function ${String(check)});`;
    const config = {
        plugins: { overkill: { rules: { semantic: nativeRule(overkillPlugin.rules['prefer-semantic-assertions']) } } },
        rules: { 'overkill/semantic': 'error' as const }
    };
    return verifyRuleSource(code, [ config ], { filename: 'example.js' }).map(function readMessage({ message }) {
        return message;
    });
}

async function observe(check: Check, operands: Operands): Promise<Observation> {
    const reads: Operand[] = [];
    const result = await executeEngineCase(function runCheck(scope) {
        check(scope, function read(operand) {
            reads.push(operand);
            return operands[operand];
        });
        return scope.assert.collect();
    });
    const outcome = result.perTest[0]?.outcome;
    const verdict = outcome?.kind === 'fail'
        ? outcome.failures.map(function readKind({ kind }) {
            return kind;
        })
        : [ outcome?.kind ?? 'missing' ];
    return { verdict, reads };
}

async function observeAll(check: Check): Promise<readonly Observation[]> {
    return await Promise.all(operandPairs.map(async function observePair(operands) {
        return await observe(check, operands);
    }));
}

const cases = Object.entries(suggestions).map(function nameSuggestion([ form, suggestion ]) {
    return { form, ...suggestion };
});

export const testNode = suite('suggested assertion equivalence', [
    table({
        title: 'suggests the replacement',
        cases,
        caseTitle({ form }) {
            return form;
        },
        test({ assert, parameters }) {
            assert.deepEqual(reportedChecks(parameters.original), [ `Use ${parameters.check} for this check.` ]);
            return assert.collect();
        }
    }),
    table({
        title: 'keeps the verdict and operand reads',
        cases,
        caseTitle({ form }) {
            return form;
        },
        async test({ assert, parameters }) {
            const replaced = await observeAll(parameters.replacement);
            const original = await observeAll(parameters.original);
            assert.deepEqual(replaced, original);
            return assert.collect();
        }
    })
]);
