import { parseAdapterFacts } from '../../config/adapter-facts.ts';
import type { TestPlan } from '../engine/engine.entry-point.ts';
import type { CheckerExecution } from './checker-plan.ts';
import {
    verifyFrozenProject,
    originalProjectFacts,
    typeAnalysis,
    type FrozenProject
} from './frozen-project.ts';
import {
    identifyOriginalSource,
    type OriginalAssertionPlan,
    type NativeSite
} from './original-assertions.ts';
import { nativeCheckResult, type SiteEvidence } from './native-results.ts';
import { collectProjectAssertions } from './project-assertions.ts';
import { projectDiagnostics } from './project-diagnostics.ts';
import { evaluateSite } from './original-evidence.ts';

import { validateCompilerProject, type RememberProjectValidation } from './project-validation-cache.ts';

const assertionsPerBatch = 16;

async function checkOriginalAssertions(
    project: FrozenProject,
    assertionPlan: OriginalAssertionPlan,
    diagnostics: Awaited<ReturnType<typeof projectDiagnostics>>,
    signal: AbortSignal
): Promise<readonly SiteEvidence[]> {
    const checked: SiteEvidence[] = [];
    const analysis = typeAnalysis(project, signal);
    const { sites } = assertionPlan;
    for (let start = 0; start < sites.length; start += assertionsPerBatch) {
        signal.throwIfAborted();
        const batch = sites.slice(start, start + assertionsPerBatch);
        const evidence = await Promise.allSettled(batch.map(async function checkSite(site) {
            const owned = site.reference.kind === 'call' ? diagnostics.get(site.reference.probe) ?? [] : [];
            return await evaluateSite(analysis, site, project.compiler.version, owned);
        }));
        checked.push(...evidence.map(function checkedSite(result) {
            if (result.status === 'rejected') {
                throw result.reason;
            }
            return result.value;
        }));
    }
    return checked;
}

type AssertionFacts = Pick<NativeSite, 'column' | 'line' | 'message' | 'owners' | 'path' | 'range'> & {
    readonly relation: NativeSite['reference']['relation'];
    readonly negated: boolean;
};
type CallAssertionFacts = AssertionFacts & { readonly reason: string | null; };

function assertionFacts(site: NativeSite): AssertionFacts | CallAssertionFacts {
    const { path, range, owners, line, column, message, reference } = site;
    return {
        path,
        range,
        owners,
        line,
        column,
        message,
        relation: reference.relation,
        negated: reference.negated,
        ...reference.kind === 'call' ? { reason: reference.reason } : {}
    };
}

export type CompilerCheck = {
    readonly facts: CheckerExecution['facts'];
    readonly verify: (signal: AbortSignal) => Promise<void>;
    readonly check: (signal: AbortSignal, remember: RememberProjectValidation) => Promise<CheckerExecution>;
};

export async function collectProject(
    plan: TestPlan,
    project: FrozenProject,
    collectionSignal: AbortSignal
): Promise<CompilerCheck> {
    const { assertionPlan, probes, scope } = await project.execute(
        collectionSignal,
        async function collectAssertions() {
            return await collectProjectAssertions(plan, project);
        }
    );
    const sourceFacts = {
        identities: plan.cases.map(function (testCase) {
            return testCase.workId;
        }),
        compilerVersion: project.compiler.version,
        projectConfigPath: project.projectConfigPath,
        configuration: originalProjectFacts(project),
        projectFingerprint: project.projectFingerprint,
        sources: assertionPlan.modules.map(identifyOriginalSource),
        inputs: project.inputFacts(),
        issues: assertionPlan.issues,
        assertions: assertionPlan.sites.map(assertionFacts)
    };
    async function checkProject(
        signal: AbortSignal,
        remember: RememberProjectValidation
    ): Promise<readonly SiteEvidence[]> {
        if (probes.length === 0) {
            await validateCompilerProject({ project, scope }, signal, async function validate() {
                await projectDiagnostics(project, scope, signal, []);
            }, remember);
            return await checkOriginalAssertions(project, assertionPlan, new Map(), signal);
        }
        const diagnostics = await projectDiagnostics(project, scope, signal, probes);
        return await checkOriginalAssertions(project, assertionPlan, diagnostics, signal);
    }
    const facts = parseAdapterFacts(sourceFacts);
    return {
        facts,
        async verify(signal) {
            await verifyFrozenProject(project, sourceFacts.sources, signal);
        },
        async check(signal, remember) {
            const started = performance.now();
            try {
                const checked = await project.execute(signal, async function checkAssertions() {
                    return await checkProject(signal, remember);
                });
                return {
                    result: nativeCheckResult({ plan, assertionPlan, checked, error: null, started }),
                    facts: parseAdapterFacts({
                        ...sourceFacts,
                        inputs: project.inputFacts(),
                        evidence: checked.map(function (entry) {
                            return {
                                ...assertionFacts(entry.site),
                                ...entry.site.reference.kind === 'call' ? { diagnostics: entry.diagnostics } : {},
                                actual: entry.actual,
                                expected: entry.expected,
                                compilerVersion: entry.compilerVersion,
                                result: entry.result
                            };
                        })
                    })
                };
            } catch (error: unknown) {
                signal.throwIfAborted();
                const failure = error instanceof Error
                    ? error
                    : new Error('Type-test checker failed.', { cause: error });
                return {
                    result: nativeCheckResult({ plan, assertionPlan, checked: null, error: failure, started }),
                    facts
                };
            }
        }
    };
}
