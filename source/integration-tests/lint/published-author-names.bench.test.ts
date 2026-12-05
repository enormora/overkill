import { TSESLint } from '@typescript-eslint/utils';
import { eslintTypeScriptParser as parser } from '../../test-support/eslint-typescript-parser.ts';
import { publishedAuthorNames } from '../../eslint-plugin/published-author-names.ts';
import {
    benchmark,
    defaultSamplingPolicy,
    rawMeasurement,
    wallClockMeasurement,
    workload
} from '../../packages/test/bench.entry-point.ts';

const ruleName = 'overkill/published-author-names';
const cases = Array
    .from({ length: 60 }, function caseSource(_entry, index) {
        return `
    test('case ${index}', function (scope) {
        const values = [${index}, ${index + 1}];
        for (const value of values) {
            scope.assert.equal(value >= ${index}, true);
        }
        return scope.assert.collect();
    })
`;
    })
    .join(',');
const suiteSource = `suite('lint rule benchmark', [${cases}])`;

function fixtureSource(isSupport: boolean): string {
    if (isSupport) {
        return `
            import { defineMacro, suite, test } from '@overkill-dev/test';
            function createGroup() { return ${suiteSource}; }
            export const createSuite = defineMacro(createGroup);
        `;
    }
    return `
        import { suite, test } from '@overkill-dev/test';
        export const testNode = ${suiteSource};
    `;
}

function lintConfig(isSupport: boolean): TSESLint.FlatConfig.Config {
    return {
        files: [ '**/*.ts' ],
        languageOptions: { parser },
        plugins: { overkill: { rules: { 'published-author-names': publishedAuthorNames } } },
        rules: { [ruleName]: isSupport ? [ 'error', 'support' ] : 'error' }
    };
}

function readRuleMilliseconds(result: Readonly<TSESLint.ESLint.LintResult>): number {
    const ruleMilliseconds = result.stats?.times.passes[0]?.rules?.[ruleName]?.total;
    if (ruleMilliseconds === undefined) {
        throw new Error('ESLint did not record timing for the author names rule.');
    }
    return ruleMilliseconds;
}

export const eslintRuleBenchmark = benchmark('published author names', {
    kind: 'runtime',
    workloads: [ workload('canonical names', { isSupport: false }), workload('macro factory', { isSupport: true }) ],
    measurement: rawMeasurement(wallClockMeasurement()),
    async measure({ sample, workload: input }) {
        const { isSupport } = input.parameters;
        const source = fixtureSource(isSupport);
        const config = lintConfig(isSupport);
        const eslint = new TSESLint.ESLint({ overrideConfigFile: true, overrideConfig: [ config ], stats: true });
        const measured = await sample.measure(async function lintFixture() {
            return eslint.lintText(source, { filePath: 'fixture.ts' });
        });
        const [ result ] = measured.value;
        if (result === undefined || result.messages.length > 0) {
            throw new Error(`Expected valid benchmark input: ${JSON.stringify(result?.messages)}`);
        }
        return { ruleMilliseconds: readRuleMilliseconds(result) };
    },
    diagnosticMetrics: [],
    budgets: {
        'canonical names': { ruleMilliseconds: { maximum: 0.1 } },
        'macro factory': { ruleMilliseconds: { maximum: 0.2 } }
    }
}, {
    annotations: {},
    controls: {},
    sampling: { ...defaultSamplingPolicy, absolutePrecision: { ruleMilliseconds: 0.01 } }
});
