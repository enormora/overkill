export type AuthoredStatements = (checks: string) => string;
type AuthoringLayer = { readonly imports: string; readonly author: (statements: AuthoredStatements) => string; };
export type AuthoringLayers = Readonly<Record<string, AuthoringLayer>>;

function caseBody(statements: AuthoredStatements): string {
    return `{ ${statements('scope.assert')} return scope.assert.collect(); }`;
}

export const caseLayers: AuthoringLayers = {
    'positional test': {
        imports: "import { test } from '@overkill-dev/test';",
        author(statements) {
            return `test('case', (scope) => ${caseBody(statements)});`;
        }
    },
    'object test': {
        imports: "import { test } from '@overkill-dev/test';",
        author(statements) {
            return `test({ title: 'case', body(scope) ${caseBody(statements)} });`;
        }
    },
    table: {
        imports: "import { table } from '@overkill-dev/test';",
        author(statements) {
            return `table({ title: 'cases', cases: [ 1 ], caseTitle: String, test(scope) ${caseBody(statements)} });`;
        }
    },
    'positional throwing test': {
        imports: "import { throwingTest } from '@overkill-dev/test/compatibility';",
        author(statements) {
            return `throwingTest('case', (scope) => ${caseBody(statements)});`;
        }
    },
    'object throwing test': {
        imports: "import { throwingTest } from '@overkill-dev/test/compatibility';",
        author(statements) {
            return `throwingTest({ title: 'case', body(scope) ${caseBody(statements)} });`;
        }
    },
    'parameterized body': {
        imports: "import { defineParameterizedTestBody } from '@overkill-dev/test';",
        author(statements) {
            return `const body = defineParameterizedTestBody((scope, input) => ${caseBody(statements)});`;
        }
    },
    macro: {
        imports: "import { defineMacro, test } from '@overkill-dev/test';",
        author(statements) {
            return `const macro = defineMacro(() => test('case', (scope) => ${caseBody(statements)}));`;
        }
    },
    'bench test': {
        imports: "import { test } from '@overkill-dev/bench';",
        author(statements) {
            return `test('case', (scope) => ${caseBody(statements)});`;
        }
    },
    'bench table from the test package': {
        imports: "import { table } from '@overkill-dev/test/bench';",
        author(statements) {
            return `table({ title: 'cases', cases: [ 1 ], caseTitle: String, test(scope) ${caseBody(statements)} });`;
        }
    },
    'bench parameterized body': {
        imports: "import { defineParameterizedTestBody } from '@overkill-dev/bench';",
        author(statements) {
            return `const body = defineParameterizedTestBody((scope, input) => ${caseBody(statements)});`;
        }
    },
    'nested runtime and resource wrappers': {
        imports: `import { test } from '@overkill-dev/test';
import { withResource, withRuntime } from '@overkill-dev/test/resources';`,
        author(statements) {
            return `test('case', withRuntime(runtime, withResource(cache, (scope) => ${caseBody(statements)})));`;
        }
    },
    'table with resources': {
        imports: `import { table } from '@overkill-dev/test';
import { withResources } from '@overkill-dev/test/resources';`,
        author(statements) {
            return `const body = withResources({ cache }, (scope) => ${caseBody(statements)});
table({ title: 'cases', cases: [ 1 ], caseTitle: String, test: body });`;
        }
    },
    'property case': {
        imports: `import { test } from '@overkill-dev/test';
import { withProperties } from '@overkill-dev/test/property';`,
        author(statements) {
            return `test('case', withProperties((scope) => ${caseBody(statements)}));`;
        }
    },
    'engine case': {
        imports: "import { createEngine } from '@overkill-dev/engine';",
        author(statements) {
            return `createEngine().createTestCase({ body(scope) ${caseBody(statements)} });`;
        }
    },
    'imported engine case factory': {
        imports: "import { createTestCase } from '@overkill-dev/engine';",
        author(statements) {
            return `createTestCase({ body(scope) ${caseBody(statements)} });`;
        }
    },
    'engine throwing case': {
        imports: "import { createEngine } from '@overkill-dev/engine';",
        author(statements) {
            return `createEngine().createThrowingTestCase({ body(scope) ${caseBody(statements)} });`;
        }
    },
    'engine table': {
        imports: "import { createEngine } from '@overkill-dev/engine';",
        author(statements) {
            return `createEngine().createTable({ cases: [ { body(scope) ${caseBody(statements)} } ] });`;
        }
    },
    'engine workload': {
        imports: "import { createEngine } from '@overkill-dev/engine';",
        author(statements) {
            return `createEngine().createWorkloadTestCase({ workloads: [ { body(scope) ${caseBody(statements)} } ] });`;
        }
    }
};

export const trialLayers: AuthoringLayers = {
    property: {
        imports: "import { property } from '@overkill-dev/property';",
        author(statements) {
            return `property({ title: 'trials', generator, test(input, scope) ${caseBody(statements)} });`;
        }
    },
    'property from the test package': {
        imports: "import { property } from '@overkill-dev/test/property';",
        author(statements) {
            return `property({ title: 'trials', generator, test(input, scope) ${caseBody(statements)} });`;
        }
    },
    'nested trial': {
        imports: `import { test } from '@overkill-dev/test';
import { withProperties } from '@overkill-dev/test/property';`,
        author(statements) {
            return `test('trials', withProperties(({ forall }) => forall(generator, (input, scope) => ${
                caseBody(statements)
            })));`;
        }
    },
    'engine property trial': {
        imports: "import { createEngine } from '@overkill-dev/engine';",
        author(statements) {
            return `createEngine().createPropertyTestCase({ body(outer) {
    return outer.forall(generator, (input, scope) => ${caseBody(statements)});
} });`;
        }
    },
    'relation run': {
        imports: "import { relation } from '@overkill-dev/property';",
        author(statements) {
            return `relation({ transform, run(input, scope) ${caseBody(statements)}, check });`;
        }
    },
    'relation check from the test package': {
        imports: "import { relation } from '@overkill-dev/test/property';",
        author(statements) {
            return `relation({ transform, run, check(observations, scope) ${caseBody(statements)} });`;
        }
    },
    'differential check': {
        imports: "import { differential } from '@overkill-dev/differential';",
        author(statements) {
            return `differential({ implementations, check(observations, scope) ${caseBody(statements)} });`;
        }
    },
    'model check': {
        imports: "import { model } from '@overkill-dev/model';",
        author(statements) {
            return `model({ title: 'model', create, run, check(state, system, scope) ${caseBody(statements)} });`;
        }
    },
    'model scenario check': {
        imports: "import { modelScenario } from '@overkill-dev/model';",
        author(statements) {
            return `modelScenario({ create, run, check(state, system, scope) ${caseBody(statements)} });`;
        }
    }
};

export const trialStepLayers: AuthoringLayers = {
    'model creation': {
        imports: "import { model } from '@overkill-dev/model';",
        author(statements) {
            return `model({ title: 'model', create(scope) ${caseBody(statements)}, run, check });`;
        }
    },
    'model operation': {
        imports: "import { model } from '@overkill-dev/model';",
        author(statements) {
            return `model({ title: 'model', create, run(operation, system, scope) ${caseBody(statements)}, check });`;
        }
    },
    'model scenario creation': {
        imports: "import { modelScenario } from '@overkill-dev/model';",
        author(statements) {
            return `modelScenario({ create(scope) ${caseBody(statements)}, run, check });`;
        }
    },
    'model scenario operation': {
        imports: "import { modelScenario } from '@overkill-dev/model';",
        author(statements) {
            return `modelScenario({ create, run(operation, system, scope) ${caseBody(statements)}, check });`;
        }
    },
    'linearizable system creation': {
        imports: "import { linearizability } from '@overkill-dev/linearizability';",
        author(statements) {
            return `linearizability({ create(scope) ${caseBody(statements)}, run, model });`;
        }
    }
};

export const checkLayers: AuthoringLayers = {
    'composite assertion': {
        imports: '',
        author(statements) {
            return `const isValid = defineCompositeAssertion({ name: 'valid', assert(check, load) {
    ${statements('check')}
} });`;
        }
    },
    'aliased composite assertion from the test package': {
        imports: "import { defineCompositeAssertion as define } from '@overkill-dev/test/assert';",
        author(statements) {
            return `const isValid = define({ name: 'valid', assert(builder, load) {
    const check = builder.annotated('response');
    ${statements('check')}
} });`;
        }
    }
};

function bindChecks(binding: string): AuthoringLayer {
    return {
        imports: "import { test } from '@overkill-dev/test';",
        author(statements) {
            return `test('case', (scope) => { ${binding} ${statements('checks')} return scope.assert.collect(); });`;
        }
    };
}

export const reachingBindings: AuthoringLayers = {
    'scope alias': bindChecks('const alias = scope; const checks = alias.assert;'),
    destructuring: bindChecks('const { assert: checks } = scope;'),
    'object holder': bindChecks(
        'const holder = { nested: { checks: scope.assert } }; const { checks } = holder.nested;'
    ),
    'computed access': bindChecks("const checks = scope['assert'];"),
    reassignment: bindChecks('let checks = unrelated; checks = scope.assert;'),
    'annotated checks': bindChecks("const checks = scope.assert.annotated('response');"),
    'namespace import': {
        imports: "import * as authoring from '@overkill-dev/test';",
        author(statements) {
            return `const { test: author } = authoring;
author('case', (scope) => ${caseBody(statements)});`;
        }
    },
    'reassigned author': {
        imports: "import { test } from '@overkill-dev/test';",
        author(statements) {
            return `let author = unrelated;
author = test;
author('case', (scope) => ${caseBody(statements)});`;
        }
    },
    'named body': {
        imports: "import { test } from '@overkill-dev/test';",
        author(statements) {
            return `const body = (scope) => ${caseBody(statements)};
const alias = body;
test('case', alias);`;
        }
    }
};

export const unrelatedBindings: AuthoringLayers = {
    'shadowed scope': {
        imports: "import { test } from '@overkill-dev/test';",
        author(statements) {
            return `test('case', (scope) => { { const scope = unrelated; ${
                statements('scope.assert')
            } } return scope.assert.collect(); });`;
        }
    },
    'rebound checks': bindChecks('let checks = scope.assert; checks = unrelated;'),
    'overwritten holder': bindChecks(
        'const holder = { checks: scope.assert }; holder.checks = unrelated; const { checks } = holder;'
    ),
    'shadowed author': {
        imports: "import { test } from '@overkill-dev/test';",
        author(statements) {
            return `const test = unrelated;
test('case', (scope) => ${caseBody(statements)});`;
        }
    },
    'rebound author': {
        imports: "import { test } from '@overkill-dev/test';",
        author(statements) {
            return `let author = test;
author = unrelated;
author('case', (scope) => ${caseBody(statements)});`;
        }
    },
    'unrelated module': {
        imports: "import { test } from 'node:test';",
        author(statements) {
            return `test('case', (scope) => ${caseBody(statements)});`;
        }
    },
    'ordinary function': {
        imports: '',
        author(statements) {
            return `function inspect(scope) ${caseBody(statements)}`;
        }
    }
};
