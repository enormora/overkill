import {
    keyReference,
    typeAssertionReference,
    type CallReference,
    type CallRejection,
    type ComparisonReference,
    type KeyArguments,
    type KeyReference
} from './assertion-reference.ts';
import { typeTable } from './type-table.ts';

export type { CallRejection } from './assertion-reference.ts';
export type { CompilerSelection, CompilerPolicy, TypeTestSettings } from './profile-settings.ts';
export { family } from './profile.entry-point.ts';

type TypeSubject<Actual> = {
    readonly equal: <Expected>() => ComparisonReference<Actual, Expected>;
    readonly notEqual: <Expected>() => ComparisonReference<Actual, Expected>;
    readonly assignableTo: <Expected>() => ComparisonReference<Actual, Expected>;
    readonly notAssignableTo: <Expected>() => ComparisonReference<Actual, Expected>;
    readonly hasKey: <Key extends PropertyKey>(...key: KeyArguments<Key>) => KeyReference<Actual, Key>;
    readonly lacksKey: <Key extends PropertyKey>(...key: KeyArguments<Key>) => KeyReference<Actual, Key>;
};

type CallSubject = {
    readonly isAccepted: () => CallReference;
    readonly isRejected: (reason: CallRejection) => CallReference;
};

type SelectTypeSubject = <Actual>(...operands: readonly [] | readonly [actual: Actual]) => TypeSubject<Actual>;

const of: SelectTypeSubject = function of<Actual>(): TypeSubject<Actual> {
    return {
        equal<Expected>() {
            return typeAssertionReference<readonly [], readonly [Actual, Expected]>('equal');
        },
        notEqual<Expected>() {
            return typeAssertionReference<readonly [], readonly [Actual, Expected]>('notEqual');
        },
        assignableTo<Expected>() {
            return typeAssertionReference<readonly [], readonly [Actual, Expected]>('assignableTo');
        },
        notAssignableTo<Expected>() {
            return typeAssertionReference<readonly [], readonly [Actual, Expected]>('notAssignableTo');
        },
        hasKey<Key extends PropertyKey>() {
            return keyReference<Actual, Key>('hasKey');
        },
        lacksKey<Key extends PropertyKey>() {
            return keyReference<Actual, Key>('lacksKey');
        }
    };
};

const ofCall: (probe: () => unknown) => CallSubject = function ofCall(): CallSubject {
    return {
        isAccepted() {
            return typeAssertionReference('acceptsCall');
        },
        isRejected(reason) {
            return typeAssertionReference(`rejectsCall (${reason})`);
        }
    };
};

export const types = Object.freeze({ of, ofCall, table: typeTable });
