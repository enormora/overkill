import { join } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test } from '@overkill-dev/test';

import { frozenTypeProject } from '../../test-support/frozen-type-project.ts';
import { assessCompilerApi, type CapabilityEvidence } from '../../test-support/type-test-api-assessment.ts';
import { relationSource } from '../../test-support/type-test-relation-project.ts';

function requireEvidence(evidence: readonly CapabilityEvidence[], name: string): CapabilityEvidence {
    const observation = evidence.find(function matches(entry) {
        return entry.requirement === name;
    });
    if (observation === undefined) {
        throw new Error(`Missing assessment evidence: ${name}`);
    }
    return observation;
}

const assertEvidence = defineCompositeAssertion({
    name: 'evidence',
    assert(check, evidence: readonly CapabilityEvidence[]) {
        return check.group([
            check.equal(evidence.length, 28),
            check.equal(
                requireEvidence(evidence, 'Overload').calls,
                2
            ),
            check.equal(
                requireEvidence(evidence, 'Generic').calls,
                1
            ),
            check.true(evidence.every(function valid(entry) {
                return !entry.errorType;
            })),
            ...([
                [ 'Literal', true, false ],
                [ 'NeverString', true, false ],
                [ 'AnyUnknown', true, true ],
                [ 'Readonly', true, true ],
                [ 'Nominal', false, false ],
                [ 'Protected', false, false ],
                [ 'Symbol', false, false ],
                [ 'Inference', true, true ],
                [ 'Imported', true, true ],
                [ 'Self', true, true ]
            ] as const)
                .map(function ([ name, forward, reverse ]) {
                    const observation = requireEvidence(evidence, name);
                    return check.group([
                        check.equal(observation.forward, forward),
                        check.equal(observation.reverse, reverse)
                    ]);
                }),
            check.deepEqual(
                requireEvidence(evidence, 'Intersection').properties,
                [ 'a', 'b' ]
            )
        ]);
    }
});

export const testNode = suite('TypeScript beta public API assessment', [
    test('observes original types and assignability without emitting files', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'tsconfig.json': JSON.stringify({
                compilerOptions: { strict: true, noEmit: true },
                files: [ 'relations.ts' ]
            }),
            'relations.ts': relationSource,
            'dependency.ts': 'export type Value = { readonly value: string };'
        });
        const before = await readdir(directory);
        for (let invocation = 0; invocation < 2; invocation += 1) {
            const evidence = await assessCompilerApi(join(directory, 'tsconfig.json'));
            scope.assert(assertEvidence, evidence);
        }
        scope.assert.deepEqual(await readdir(directory), before);
        scope.assert.equal(await readFile(join(directory, 'relations.ts'), 'utf8'), relationSource);
        return scope.assert.collect();
    }),
    test('retains inherited strict null checking', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'base.json': JSON.stringify({ compilerOptions: { strict: true, noEmit: true } }),
            'tsconfig.json': JSON.stringify({ extends: './base.json', files: [ 'relations.ts' ] }),
            'relations.ts': 'export type NullActual = null; export type NullExpected = string;'
        });
        const evidence = await assessCompilerApi(join(directory, 'tsconfig.json'));
        scope.assert.equal(evidence[0]?.forward, false);
        return scope.assert.collect();
    }),
    test('rejects unavailable referenced declarations without building them', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'tsconfig.json': JSON.stringify({
                compilerOptions: { disableSourceOfProjectReferenceRedirect: true },
                references: [ { path: './dependency' } ],
                files: [ 'relations.ts' ]
            }),
            'relations.ts':
                "export type RefActual = import('./dependency/value.js').Value; export type RefExpected = string;",
            'dependency/tsconfig.json': JSON.stringify({ compilerOptions: { composite: true }, files: [ 'value.ts' ] }),
            'dependency/value.ts': 'export type Value = string;'
        });
        await scope.assert.rejects(async function missingOutput() {
            await assessCompilerApi(join(directory, 'tsconfig.json'));
        }, { message: 'The assessment project has compiler diagnostics.' });
        scope.assert.deepEqual(await readdir(join(directory, 'dependency')), [ 'tsconfig.json', 'value.ts' ]);
        return scope.assert.collect();
    }),
    test('rejects compiler diagnostics and releases the failed invocation', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'tsconfig.json': JSON.stringify({ files: [ 'invalid.ts' ] }),
            'invalid.ts': 'export type Invalid = Missing;'
        });
        for (let invocation = 0; invocation < 2; invocation += 1) {
            await scope.assert.rejects(async function invalidProject() {
                await assessCompilerApi(join(directory, 'tsconfig.json'));
            }, { message: 'The assessment project has compiler diagnostics.' });
        }
        return scope.assert.collect();
    })
]);
