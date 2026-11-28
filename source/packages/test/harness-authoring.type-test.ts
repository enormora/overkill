import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '../type-test/type-test.entry-point.ts';
import { type IsAssignable, isEqualTo } from '../../test-support/type-relations.ts';
import {
    type DefinedHarness,
    type ExactHarnessOverrides,
    defineHarness,
    type HarnessOverrides,
    type HarnessPartFactories,
    type HarnessPartFactory,
    type HarnessParts
} from './test.entry-point.ts';

type TypeHarnessLoadValue = (id: string) => string;

type TypeHarnessParts = {
    readonly events: readonly string[];
    readonly loadValue: TypeHarnessLoadValue;
};

type TypeObjectHarnessOverrides = {
    readonly events?: readonly string[];
    readonly loadValue?: TypeHarnessLoadValue;
};

type TypeFunctionHarnessOverrides = {
    readonly label?: string;
    readonly loadValue?: TypeHarnessLoadValue;
};

type TypeHarnessWithRequiredOverrides = {
    readonly label: string;
};

type TypeHarnessCreated = {
    readonly events: readonly string[];
    readonly loadValue: TypeHarnessLoadValue;
    readonly subject: (id: string) => string;
};

type TypeLabelHarness = {
    readonly label: string;
    readonly loadValue: TypeHarnessLoadValue;
};

const partFactories = {
    events(): readonly string[] {
        return [ 'created' ];
    },
    loadValue(): TypeHarnessLoadValue {
        return function loadValue(id) {
            return id;
        };
    }
};

function createSubject(parts: TypeHarnessParts): TypeHarnessCreated {
    return {
        subject(id) {
            return parts.loadValue(id);
        },
        ...parts
    };
}

function createLabel(overrides: TypeFunctionHarnessOverrides): TypeLabelHarness {
    return {
        label: overrides.label ?? 'default',
        loadValue: overrides.loadValue ?? function loadValue(id) {
            return id;
        }
    };
}

async function createAsyncLabel(overrides: TypeFunctionHarnessOverrides): Promise<TypeLabelHarness> {
    const loadValue = overrides.loadValue ?? function loadValue(id) {
        return id;
    };

    return {
        label: overrides.label ?? 'default',
        loadValue
    };
}

function createInvalidHarness(overrides: TypeHarnessWithRequiredOverrides): string {
    return overrides.label;
}

export const testNode = suite('Harness composition and sparse overrides', [
    suite('defines object-form harnesses with exact sparse overrides', [
        test('types the harness and its creation forms', function (scope) {
            const objectHarness = defineHarness(partFactories, createSubject);
            scope.assert(types.equal<
                IsAssignable<
                    typeof objectHarness,
                    DefinedHarness<HarnessOverrides<TypeHarnessParts>, TypeHarnessCreated>
                >,
                true
            >());
            const comparisons = {
                create: isEqualTo<TypeHarnessCreated>()(objectHarness.create()),
                create2: isEqualTo<TypeHarnessCreated>()(objectHarness.create({})),
                create3: isEqualTo<TypeHarnessCreated>()(objectHarness.create({
                    loadValue(id) {
                        return id;
                    }
                }))
            } as const;
            scope.assert(types.equal<typeof comparisons, {
                readonly create: true;
                readonly create2: true;
                readonly create3: true;
            }>());
            const badVariableOverride = {
                loadValue(id: string) {
                    return id;
                },
                missing: true
            };
            scope.assert(types.rejectsCall('argument-type'), function () {
                return objectHarness.create({ missing: true });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return objectHarness.create(badVariableOverride);
            });
            return scope.assert.collect();
        }),
        test('rejects unknown overrides', function (scope) {
            scope.assert(types.equal<IsAssignable<typeof partFactories, HarnessPartFactories>, true>());
            scope.assert(types.equal<IsEqual<HarnessPartFactory<string>, () => string>, true>());
            scope.assert(types.equal<IsEqual<HarnessParts<typeof partFactories>, TypeHarnessParts>, true>());
            scope.assert(types.equal<IsEqual<HarnessOverrides<TypeHarnessParts>, TypeObjectHarnessOverrides>, true>());
            scope.assert(types.equal<
                IsAssignable<
                    { readonly missing: true; },
                    ExactHarnessOverrides<{ readonly missing: true; }, TypeObjectHarnessOverrides>
                >,
                false
            >());
            return scope.assert.collect();
        })
    ]),
    test('defines function-form harnesses with sparse typed overrides', function (scope) {
        const syncHarness = defineHarness(createLabel);
        const asyncHarness = defineHarness(createAsyncLabel);
        const badVariableOverride = { label: 'bad', missing: true };

        const comparisons2 = {
            create: isEqualTo<TypeLabelHarness>()(syncHarness.create()),
            custom: isEqualTo<TypeLabelHarness>()(syncHarness.create({ label: 'custom' })),
            async: isEqualTo<Promise<TypeLabelHarness>>()(asyncHarness.create())
        } as const;
        scope.assert(types.equal<typeof comparisons2, {
            readonly create: true;
            readonly custom: true;
            readonly async: true;
        }>());
        scope.assert(types.rejectsCall('argument-type'), function () {
            return syncHarness.create({ missing: true });
        });
        scope.assert(types.rejectsCall('argument-type'), function () {
            return syncHarness.create(badVariableOverride);
        });
        scope.assert(types.rejectsCall('argument-count'), function () {
            return defineHarness(createInvalidHarness);
        });
        return scope.assert.collect();
    })
]);
