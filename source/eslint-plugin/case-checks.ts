import type { TSESLint, TSESTree as Tree } from '@typescript-eslint/utils';
import type { AssertAssertionFacade } from '../test-backbone/assertion-facade.ts';
import { ownsNestedTrial, type ScopeParameter, scopeParameters } from './authoring-contracts.ts';
import type { BindingAnalysis } from './binding-analysis.ts';
import type { BindingOrigin, FunctionNode } from './binding-origin.ts';

type Call = Readonly<Tree.CallExpression>;

export type CaseChecks = {
    readonly calls: ReadonlySet<Call>;
    readonly bodies: ReadonlySet<FunctionNode>;
};

const typeTestPackage = '@overkill-dev/type-test';
const facadeMethodPathLength = 2;
const derivations: ReadonlySet<string> = new Set<keyof AssertAssertionFacade | 'bind' | 'collect'>([
    'annotated',
    'bind',
    'collect'
]);

function belongsToScope(origin: BindingOrigin, scopes: readonly ScopeParameter[]): boolean {
    const { root } = origin;
    return root.kind === 'parameter' && scopes.some(function ownsParameter({ body, index }) {
        return body === root.owner && index === root.index;
    });
}

function recordsCheck(path: BindingOrigin['path']): boolean {
    const [ surface, method ] = path;
    return (surface === 'assert' || surface === 'require') && path.length <= facadeMethodPathLength &&
        (method === undefined || !derivations.has(method));
}

function startsAtTypeTestImport(analysis: BindingAnalysis, origin: BindingOrigin | null): boolean {
    if (origin?.root.kind === 'call') {
        return startsAtTypeTestImport(analysis, analysis.originOf(origin.root.node.callee));
    }
    return origin?.root.kind === 'import' && origin.root.source === typeTestPackage;
}

function passesStaticReference(analysis: BindingAnalysis, call: Call, origin: BindingOrigin): boolean {
    const [ reference ] = call.arguments;
    return origin.path.length === 1 && reference !== undefined &&
        startsAtTypeTestImport(analysis, analysis.originOf(reference));
}

export function findCaseChecks(
    source: Readonly<TSESLint.SourceCode>,
    analysis: BindingAnalysis,
    calls: readonly Call[]
): CaseChecks {
    const scopes = scopeParameters(source, analysis, calls).filter(function completesWithChecks({ role }) {
        return role !== 'trialStep';
    });
    const checks = calls.filter(function isCheck(call) {
        const origin = analysis.originOf(call.callee);
        if (origin === null || !belongsToScope(origin, scopes)) {
            return false;
        }
        return ownsNestedTrial(origin, scopes) ||
            recordsCheck(origin.path) && !passesStaticReference(analysis, call, origin);
    });
    return {
        calls: new Set(checks),
        bodies: new Set(scopes.map(function readBody({ body }) {
            return body;
        }))
    };
}
