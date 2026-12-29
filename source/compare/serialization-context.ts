import { ambientValue } from '../platform/platform.ts';
import { defaultSerializationBudget, type SerializationBudget } from './serialized-value-shape.ts';

const budgets = ambientValue<SerializationBudget>(Symbol.for('@overkill-dev/serialization-budget/v1'), 'attempt');

export function currentSerializationBudget(): SerializationBudget {
    return budgets.read() ?? defaultSerializationBudget;
}

export function withSerializationBudget<Value>(budget: SerializationBudget, operation: () => Value): Value {
    return budgets.runWith(budget, operation);
}
