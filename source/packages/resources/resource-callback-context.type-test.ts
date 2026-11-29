import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import {
    defineResource
} from './resources.entry-point.ts';

type Database = {
    readonly query: (sql: string) => Promise<readonly string[]>;
};

type Server = {
    readonly url: string;
};

const database = defineResource({
    name: 'database',
    scope: 'per-case',
    requirements: [
        { kind: 'exclusive-resource', name: 'database' },
        { kind: 'startup-budget-milliseconds', minimumMilliseconds: 1000 }
    ],
    acquire(): Database {
        return {
            async query() {
                return [];
            }
        };
    },
    dispose() {
        return undefined;
    }
});

export const testNode = suite('resource callbacks', [
    test('infers database dependencies in resource callbacks', function (scope) {
        defineResource({
            name: 'server',
            scope: 'shared-per-worker',
            requirements: [ { kind: 'single-worker' } ],
            dependencies: { database },
            async acquire(context): Promise<Server> {
                scope.assert(types.equal<IsEqual<typeof context.dependencies.database, Database>, true>());
                scope.assert(
                    types.equal<
                        IsEqual<
                            typeof context.dependencies.database.query,
                            (sql: string) => Promise<readonly string[]>
                        >,
                        true
                    >()
                );
                const queryResult = await context.dependencies.database.query('url');

                return { url: String(queryResult[0]) };
            },
            dispose(_server, context) {
                scope.assert(types.equal<IsEqual<typeof context.dependencies.database, Database>, true>());
            }
        });
        return scope.assert.collect();
    }),
    test('infers scenario keys in resource callbacks', function (scope) {
        defineResource({
            name: 'scenario-database',
            scope: 'per-case',
            requirements: [],
            scenarios: {
                database: {
                    default: 'populated',
                    timing: 'acquire',
                    values: [ 'populated', 'empty' ]
                }
            },
            acquire(context) {
                scope.assert(types.equal<typeof context.scenarios.database, 'empty' | 'populated'>());

                return context.scenarios.database;
            },
            dispose(_handle, context) {
                scope.assert(types.equal<typeof context.scenarios.database, 'empty' | 'populated'>());
            }
        });
        return scope.assert.collect();
    })
]);
