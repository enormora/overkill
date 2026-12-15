import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { test } from '@overkill-dev/test';
import { Random, configureGlobal, readConfigureGlobal, resetConfigureGlobal } from 'fast-check';
import { xoroshiro128plus } from 'pure-rand/generator/xoroshiro128plus';

import { generatorContext } from '../../test-support/generator-execution.ts';
import { gen } from '../../property/generators.ts';
import { generateInput } from '../../property/generator-input.ts';

export const testNode = test(
    'isolates generation and reconstruction from backend global sizing defaults',
    function (scope) {
        const previous = readConfigureGlobal();
        scope.cleanup(function restoreBackendDefaults() {
            resetConfigureGlobal();
            configureGlobal(previous);
        });
        const generator = gen.record({
            values: gen.array(gen.integer({ min: 0, max: 100 })),
            text: gen.string(),
            bytes: gen.bytes(),
            choice: gen.choice(gen.constant(null), gen.boolean())
        });
        const root = generateInput(
            generator,
            new Random(xoroshiro128plus(42)),
            undefined,
            generatorContext(100, 3, 100_000)
        );
        const expected = root.reconstruct();
        configureGlobal({ baseSize: 'large', defaultSizeToMaxWhenMaxSpecified: true });
        scope.assert(
            defineCompositeAssertion({
                name: 'isolates generation and reconstruction from backend global sizing defaults',
                assert(check) {
                    const random = new Random(xoroshiro128plus(42));
                    const checks = [
                        check.deepEqual(root.reconstruct(), expected),
                        check.deepEqual(
                            generateInput(
                                generator,
                                random,
                                undefined,
                                generatorContext(100, 3, 100_000)
                            )
                                .reconstruct(),
                            expected
                        )
                    ] as const;
                    return check.group(checks);
                }
            })
        );
        return scope.assert.collect();
    }
);
