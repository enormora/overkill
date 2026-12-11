import { workIdentityKey, type TestPlan } from '../engine/engine.entry-point.ts';
import { discoveredModulePaths, resolveDiagnosticScope, type DiagnosticScope } from './diagnostic-scope.ts';
import type { FrozenProject } from './frozen-project.ts';
import { collectOriginalAssertions, type NativeSite, type OriginalAssertionPlan } from './original-assertions.ts';
import { projectSourceAnalysis } from './project-source-analysis.ts';

type ProjectAssertions = {
    readonly assertionPlan: OriginalAssertionPlan;
    readonly probes: readonly NativeSite[];
    readonly scope: DiagnosticScope;
};

function unselectedCases(plan: TestPlan, version: string): TestPlan['cases'] | null {
    const selected = new Set(plan.cases.map(function identity(entry) {
        return workIdentityKey(entry.workId);
    }));
    const [ first, ...rest ] = plan.discoveredCases.filter(function unselected(entry) {
        return entry.workId.familyVariant?.key === `typescript@${version}` &&
            !selected.has(workIdentityKey(entry.workId));
    });
    return first === undefined ? null : [ first, ...rest ];
}

function callProbes(sites: readonly NativeSite[]): readonly NativeSite[] {
    const byCall = new Map(
        sites
            .filter(function isCallProbe(site) {
                return site.reference.kind === 'call';
            })
            .map(function assertionCall(site) {
                return [ site.call, site ];
            })
    );
    return Array.from(byCall.values());
}

export async function collectProjectAssertions(plan: TestPlan, project: FrozenProject): Promise<ProjectAssertions> {
    const analysis = projectSourceAnalysis(project);
    const selected = await collectOriginalAssertions(analysis, plan);
    const otherCases = unselectedCases(plan, project.compiler.version);
    const unselected = otherCases === null
        ? null
        : await collectOriginalAssertions(analysis, { ...plan, cases: otherCases });
    const paths = await project.sourceProgram.getSourceFileNames();
    const scope = resolveDiagnosticScope(paths, discoveredModulePaths(plan, project.projectRoot), [
        ...selected.bodies,
        ...unselected?.bodies ?? []
    ]);
    return { assertionPlan: selected, probes: callProbes([ ...selected.sites, ...unselected?.sites ?? [] ]), scope };
}
