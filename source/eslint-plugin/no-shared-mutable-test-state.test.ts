import { defineTypeScriptRuleTests } from '@overkill-dev/eslint-test';
import { overkillPlugin } from '../packages/eslint-plugin/eslint-plugin.entry-point.ts';

function authorCase(setup: string, body: string): string {
    return `import { test as check } from '@overkill-dev/test';
${setup}
check('updates state', scope => {
    ${body}
    return scope.assert.collect();
});`;
}

const shared = 'const shared = { count: 0, items: [] };';
const ruleTests = await defineTypeScriptRuleTests({
    name: 'no-shared-mutable-test-state',
    rule: overkillPlugin.rules['no-shared-mutable-test-state'],
    configs: { javascript: {} },
    defaultConfigs: [ 'javascript' ],
    valid: [
        authorCase(shared, 'const { count } = shared; const copy = { ...shared }; copy.count = count + 1;'),
        authorCase(shared, 'let target = shared; target = { count: 0 }; target.count++;'),
        authorCase(shared, 'const shared = { count: 0 }; shared.count++;'),
        authorCase(shared, 'const Object = { assign() {} }; Object.assign(shared, {});'),
        authorCase(shared, 'const snapshot = () => { shared.count++; }; consume(snapshot);'),
        authorCase(shared, 'update(shared);'),
        authorCase(shared, 'const box = { shared }; box.shared = { count: 0 };'),
        authorCase('const fixture = { push() {} };', 'fixture.push(1);'),
        authorCase('const items = []; const alias = items; alias.push = () => {};', 'items.push(1);'),
        authorCase(shared, 'const { resources: { cache } } = scope; const box = { cache }; box.cache.items.push(1);'),
        authorCase(shared, 'const cache = scope.runtimes.api.cache; cache.state.entries[0].count++;'),
        ...[ 'per-run', 'per-file', 'per-suite', 'per-case', 'shared-per-worker' ].map(
            function useDeclaredResource(lifetime) {
                return `import { test } from '@overkill-dev/test';
import { defineResource, withResources } from '@overkill-dev/test/resources';
const fixture = defineResource({ scope: '${lifetime}', acquire: () => ({ count: 0 }) });
test('updates fixture', withResources({ fixture }, ({ resources }) => {
    const { fixture: alias } = resources;
    alias.count++;
}));`;
            }
        )
    ],
    invalid: [
        authorCase('let count = 0;', 'count++;'),
        authorCase('let count = 0;', 'for (count of [1]) {}'),
        authorCase(shared, 'const alias = shared; alias.count += 1;'),
        authorCase(shared, 'let alias = {}; alias = shared; delete alias.count;'),
        authorCase(shared, 'const box = { shared }; const { shared: alias } = box; alias.count++;'),
        authorCase(shared, 'const alias = flag ? shared : { count: 0 }; alias.count++;'),
        authorCase(shared, 'const copy = { ...shared }; copy.items.push(1);'),
        authorCase('const items = new Map();', 'const alias = items; alias.set("key", 1);'),
        authorCase(shared, 'Object.assign(shared, { count: 1 });'),
        authorCase(shared, 'for (shared.count of [1]) {}'),
        authorCase(shared, '({ value: shared.count } = { value: 1 });'),
        authorCase(
            "import { fixture } from './fixture.js';",
            'const { state: alias } = fixture; alias.deep.child.value.count++;'
        ),
        authorCase('let escaped;', 'escaped = scope.resources.cache;'),
        `import { createEngine } from '@overkill-dev/engine';
const { createTestCase } = createEngine();
const shared = { count: 0 };
export const fragment = createTestCase({ body() { shared.count++; } });`,
        `import { test } from '@overkill-dev/test';
import { withResource } from '@overkill-dev/test/resources';
const shared = { count: 0 };
test('wrapped', withResource(cache, scope => { shared.count++; }));`
    ]
        .map(function expectSharedWrite(code) {
            return { code, errors: [ { messageId: 'sharedMutation' } ] };
        })
});

export const testNode = ruleTests.examples();
