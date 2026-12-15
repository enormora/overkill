import { table, suite } from '@overkill-dev/test';

import { createCoverageSourceCache } from '../../../run/coverage-runtime-source.ts';

export const testNode = suite('Coverage runtime source', [
    table({
        title: 'classifies runtime',
        cases: [
            { source: '', runtime: false },
            { source: `${String.fromCodePoint(65_279)} /* documentation */ \n // more documentation`, runtime: false },
            { source: '#!/usr/bin/env node\n; ;', runtime: false },
            { source: 'export {}', runtime: false },
            { source: 'export /* comment */ { /* comment */ }; ; export {};', runtime: false },
            { source: 'interface Box { value: string }', runtime: false },
            { source: 'export type Box<T> = { value: T };', runtime: false },
            { source: 'import type { Box } from "./missing.ts"; export type { Box };', runtime: false },
            { source: 'declare const value: number; export {};', runtime: false },
            { source: 'declare class Box { replace<T>(value: T): T; }', runtime: false },
            { source: 'declare namespace Box { type Value = string; }', runtime: false },
            { source: [ 'type Box = `value:', '{string}`; export {};' ].join('$'), runtime: false },
            { source: 'import "./effect.ts";', runtime: true },
            { source: 'import {} from "./effect.ts";', runtime: true },
            { source: 'export {} from "./effect.ts";', runtime: true },
            { source: 'export * from "./effect.ts";', runtime: true },
            { source: 'export {}; const value: number = 42;', runtime: true },
            { source: 'export {}; `literal // comment`;', runtime: true },
            { source: '/[/*]/;', runtime: true },
            { source: '"// comment";', runtime: true },
            { source: 'class Box {}', runtime: true },
            { source: 'function replace<T>(value: T): T { return value; }', runtime: true }
        ],
        caseTitle(scenario) {
            return `classifies runtime in ${JSON.stringify(scenario.source)}`;
        },
        test(scope) {
            const scenario = scope.parameters;

            const cache = createCoverageSourceCache();

            for (const extension of [ 'ts', 'mts', 'cts' ]) {
                scope.assert.equal(
                    cache.inspect(scenario.source, `source.${extension}`).hasRuntime,
                    scenario.runtime
                );
            }
            return scope.assert.collect();
        }
    })
]);
