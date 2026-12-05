import { z } from 'zod/v4';
import {
    propertyObservationContractFailure,
    type PropertyInvocationSummary
} from '../packages/engine/engine.entry-point.ts';
import { propertyLabels } from './property-targets.ts';
import type { PropertyCoverageRequirement } from './property-definition.ts';

const percentScale = 100;
const decimalBase = 10n;
const coverageConditionSchema = z.boolean();
const noCoverageLabels: ReadonlySet<string> = new Set();
const labelSchema = z.string().refine(function nonblank(label) {
    return label.trim().length > 0;
});
const requirementsSchema = z
    .array(
        z
            .strictObject({
                label: labelSchema,
                minimumPercent: z.number().min(0).max(percentScale)
            })
            .readonly()
    )
    .refine(function uniqueLabels(entries) {
        const labels = new Set(entries.map(function (entry) {
            return entry.label;
        }));
        return labels.size === entries.length;
    })
    .readonly();

export type CoverageSnapshot = PropertyInvocationSummary['coverage'];

export type CoverageTrial = {
    readonly cover: (label: string, condition: boolean) => void;
    readonly finish: (passed: boolean) => void;
};
export type PropertyCoverage = {
    readonly trial: (phase: string) => CoverageTrial;
    readonly snapshot: () => CoverageSnapshot;
    readonly unmet: () => readonly PropertyCoverageRequirement[];
};

export function coverageRequirements(value: unknown): readonly PropertyCoverageRequirement[] {
    return requirementsSchema.parse(value);
}

function assertCoverageCondition(condition: boolean): void {
    const parsed = coverageConditionSchema.safeParse(condition);
    if (!parsed.success) {
        propertyObservationContractFailure(parsed.error.message);
    }
}

function trialCoverage(
    observe: (label: string) => void,
    commit: (hits: ReadonlySet<string>, passed: boolean, labels: ReadonlySet<string>) => void
): CoverageTrial {
    let active = true;
    let hits: Set<string> | null = null;
    let labels: Set<string> | null = null;
    return {
        cover(label, condition) {
            if (!active) {
                propertyObservationContractFailure('Property coverage observation outlived its trial.');
            }
            observe(label);
            labels = labels ?? new Set();
            labels.add(label);
            assertCoverageCondition(condition);
            if (condition) {
                hits = hits ?? new Set();
                hits.add(label);
            }
        },
        finish(passed) {
            active = false;
            commit(hits ?? noCoverageLabels, passed, labels ?? noCoverageLabels);
        }
    };
}

const decimalParts = 2;

function meetsPercentage(hits: number, denominator: number, percent: number): boolean {
    const [ coefficient = '0', exponent = '0' ] = String(percent).split('e', decimalParts);
    const [ whole = '0', fraction = '' ] = coefficient.split('.', decimalParts);
    const precision = fraction.length - Number(exponent);
    const units = BigInt(whole + fraction);
    const scale = decimalBase ** BigInt(Math.abs(precision));
    const observed = BigInt(hits) * BigInt(percentScale);
    const required = BigInt(denominator) * units;
    return precision >= 0 ? observed * scale >= required : observed >= required * scale;
}

export function createCoverage(
    requirements: readonly PropertyCoverageRequirement[],
    observeLabel: (label: string) => void
): PropertyCoverage {
    const phases = new Map<string, Map<string, number>>();
    const phaseDenominators = new Map<string, number>();
    const eligible = new Map<string, number>();
    let denominator = 0;
    requirements.forEach(function register(entry) {
        observeLabel(entry.label);
    });
    return {
        trial(phase) {
            return trialCoverage(observeLabel, function commit(hits, passed, labels) {
                phaseDenominators.set(phase, (phaseDenominators.get(phase) ?? 0) + 1);
                if (passed && [ 'exploration', 'exhaustive' ].includes(phase)) {
                    hits.forEach(function countEligible(label) {
                        eligible.set(label, (eligible.get(label) ?? 0) + 1);
                    });
                    denominator += 1;
                }
                const counts = phases.get(phase) ?? new Map<string, number>();
                labels.forEach(function observeMissing(label) {
                    if (!counts.has(label)) {
                        counts.set(label, 0);
                    }
                });
                hits.forEach(function countHit(label) {
                    counts.set(label, (counts.get(label) ?? 0) + 1);
                });
                phases.set(phase, counts);
            });
        },
        snapshot() {
            const contents = {
                phaseDenominators: Object.freeze(Object.fromEntries(phaseDenominators)),
                eligibleHits: Object.freeze(Object.fromEntries(eligible)),
                denominator,
                requirements,
                phases: Object.freeze(Object.fromEntries(
                    Array.from(phases, function ([ phase, counts ]) {
                        return [ phase, Object.freeze(Object.fromEntries(counts)) ];
                    })
                ))
            };
            return Object.freeze(contents);
        },
        unmet() {
            return requirements.filter(function unmet(entry) {
                const hits = eligible.get(entry.label) ?? 0;
                return denominator === 0 || !meetsPercentage(hits, denominator, entry.minimumPercent);
            });
        }
    };
}

type InvocationCoverage = PropertyCoverage & {
    readonly observeLabel: (label: string) => void;
};

export function invocationCoverage(
    requirements: readonly PropertyCoverageRequirement[],
    maxLabels: number
): InvocationCoverage {
    const observeLabel = propertyLabels(maxLabels);
    return { ...createCoverage(requirements, observeLabel), observeLabel };
}
