export const maximumOperandTypes = 2048;
const maximumIdenticalOperandTypes = 32_768;
const identicalOperandBatchSize = 64;
export const recoveryTypeReason = 'Recovery types cannot establish a type relation.';

type InspectableOperand = {
    readonly id: number;
    readonly isErrorType: () => boolean;
};

function operandProblem(type: InspectableOperand, inspected: number, limit: number): string | null {
    if (type.isErrorType()) {
        return recoveryTypeReason;
    }
    return inspected >= limit
        ? `Type relation operands exceed the supported inspection limit of ${limit} types.`
        : null;
}

const inspectionPolicies = {
    identity: { limit: maximumIdenticalOperandTypes, batchSize: identicalOperandBatchSize },
    standard: { limit: maximumOperandTypes, batchSize: 1 }
} as const;
export type OperandInspection = keyof typeof inspectionPolicies;
type InspectionPolicy = typeof inspectionPolicies[OperandInspection];
type PendingOperands<Operand> = {
    readonly hasPending: () => boolean;
    readonly takeUnseen: () => Operand | undefined;
    readonly inspectedCount: () => number;
    readonly add: (children: readonly Operand[]) => void;
};
type OperandBatch<Operand> =
    { readonly kind: 'batch'; readonly types: readonly Operand[]; } |
    { readonly kind: 'problem'; readonly problem: string; };

function createPendingOperands<Operand extends InspectableOperand>(
    operands: readonly Operand[]
): PendingOperands<Operand> {
    const pending = Array.from(operands);
    const seen = new Set<number>();
    return {
        hasPending() {
            return pending.length > 0;
        },
        takeUnseen() {
            for (let type = pending.pop(); type !== undefined; type = pending.pop()) {
                if (!seen.has(type.id)) {
                    seen.add(type.id);
                    return type;
                }
            }
            return undefined;
        },
        inspectedCount() {
            return seen.size;
        },
        add(children) {
            for (const child of children) {
                pending.push(child);
            }
        }
    };
}

function readOperandBatch<Operand extends InspectableOperand>(
    operands: PendingOperands<Operand>,
    policy: InspectionPolicy
): OperandBatch<Operand> {
    const types: Operand[] = [];
    for (let type = operands.takeUnseen(); type !== undefined; type = operands.takeUnseen()) {
        const problem = operandProblem(type, operands.inspectedCount() - 1, policy.limit);
        if (problem !== null) {
            return { kind: 'problem', problem };
        }
        types.push(type);
        if (types.length === policy.batchSize) {
            break;
        }
    }
    return { kind: 'batch', types };
}

type InspectionInput<Operand> = {
    readonly signal: AbortSignal;
    readonly readChildren: (operand: Operand) => Promise<readonly Operand[]>;
};

export async function inspectOperands<Operand extends InspectableOperand>(
    input: InspectionInput<Operand>,
    operands: readonly Operand[],
    inspection: OperandInspection
): Promise<string | null> {
    const queue = createPendingOperands(operands);
    while (queue.hasPending()) {
        input.signal.throwIfAborted();
        const batch = readOperandBatch(queue, inspectionPolicies[inspection]);
        if (batch.kind === 'problem') {
            return batch.problem;
        }
        const inspected = await Promise.all(batch.types.map(input.readChildren));
        queue.add(inspected.flat());
    }
    return null;
}
