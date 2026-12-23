import type { TSESLint, TSESTree as Tree } from '@typescript-eslint/utils';
import type { BindingAnalysis } from './binding-analysis.ts';
import { indexFunctionFrames } from './binding-frames.ts';
import { enclosingFunction, type FunctionNode } from './binding-origin.ts';
import { callbackMayNeverRun, indexFunctionUses, isStoredLocally } from './callback-invocation.ts';
import { findCaseChecks } from './case-checks.ts';
import { canCompleteWithout } from './completion-paths.ts';
import { findGuaranteedArrival } from './guaranteed-iteration.ts';
import type { Frame } from './reaching-bindings.ts';

type Node = Readonly<Tree.Node>;
type Call = Readonly<Tree.CallExpression>;
type SourceCode = Readonly<TSESLint.SourceCode>;
type CheckPosition = { readonly skippable: boolean; readonly localFunction: FunctionNode | null; };

function checkLocator(
    source: SourceCode,
    frames: ReadonlyMap<FunctionNode, Frame>,
    bodies: ReadonlySet<FunctionNode>
): (check: Call) => CheckPosition {
    function canSkip(owner: FunctionNode, node: Node): boolean {
        const frame = frames.get(owner);
        const completesWithout = frame !== undefined && canCompleteWithout(frame, node, function findArrival(loop) {
            return findGuaranteedArrival(source, loop);
        });
        return completesWithout || callbackMayNeverRun(source, owner);
    }

    function locate(node: Node): CheckPosition {
        const owner = enclosingFunction(node);
        if (owner === null) {
            return { skippable: false, localFunction: null };
        }
        const skippable = canSkip(owner, node);
        if (bodies.has(owner)) {
            return { skippable, localFunction: null };
        }
        if (isStoredLocally(owner)) {
            return { skippable, localFunction: owner };
        }
        const callback = locate(owner);
        return { ...callback, skippable: skippable || callback.skippable };
    }

    return locate;
}

export function findSkippableChecks(
    source: SourceCode,
    analysis: BindingAnalysis,
    root: Frame,
    calls: readonly Call[]
): ReadonlySet<Call> {
    const checks = findCaseChecks(source, analysis, calls);
    const uses = indexFunctionUses(source, analysis, calls);
    const locate = checkLocator(source, indexFunctionFrames(root), checks.bodies);
    const pending = Array.from(checks.calls);
    const inspected = new Set<Call>();
    const skippable = new Set<Call>();

    function inspect(check: Call): void {
        if (inspected.has(check)) {
            return;
        }
        inspected.add(check);
        const { skippable: canSkip, localFunction } = locate(check);
        if (canSkip) {
            skippable.add(check);
        }
        const functionUses = localFunction === null ? undefined : uses.get(localFunction);
        functionUses?.forEach(function followUse({ call, mayNeverRun }) {
            if (mayNeverRun) {
                skippable.add(call);
            }
            pending.push(call);
        });
    }

    while (pending.length > 0) {
        pending.splice(0).forEach(inspect);
    }
    return skippable;
}
