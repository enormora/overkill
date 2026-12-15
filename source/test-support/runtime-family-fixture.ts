import { z } from 'zod/v4';
import { defineTestFamily, type TestFamily } from '../packages/engine/engine.entry-point.ts';

export function runtimeFamily(record: (event: string) => void): TestFamily<{ readonly count: number; }> {
    return defineTestFamily({
        id: '@example/runtime',
        version: '1',
        module: null,
        features: { execution: 'runtime', processModels: [ 'in-process' ], profileOptions: [] },
        parseSettings(input) {
            const settings = z.strictObject({ count: z.number() }).parse(input);
            return { count: settings.count + 1 };
        },
        async load() {
            record('load');
            return {
                async prepare(input) {
                    record(`prepare:${input.settings.count}`);
                    return {
                        testPlan: input.testPlan,
                        facts: null,
                        async dispose() {
                            record('dispose');
                        },
                        async collect() {
                            record('collect');
                            return { kind: 'runtime', facts: null };
                        }
                    };
                }
            };
        }
    });
}
