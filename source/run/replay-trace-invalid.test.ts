import { table, suite } from '@overkill-dev/test';

import { placementPlan } from '../test-support/worker-pool-placement-validation-fixture.ts';
import type { PlacementPlan } from './run-types.ts';
import type { PlacementTraceEntry } from './placement-trace.ts';
import { compileReplayTrace, type ReplayAssignment } from './replay-trace-plan.ts';
import { validateReplayPlacement } from './replay-placement-validation.ts';

type TraceFixture = {
    readonly plan: PlacementPlan;
    readonly unit: PlacementPlan['units'][number];
    readonly assignment: ReplayAssignment;
};
type InvalidTrace = {
    readonly title: string;
    readonly entries: (fixture: TraceFixture) => readonly PlacementTraceEntry[];
    readonly message: string;
};
function traceFixture(): TraceFixture {
    const plan = placementPlan();
    const [ unit ] = plan.units;
    if (unit === undefined) {
        throw new Error('Expected fixture work.');
    }
    return {
        plan,
        unit,
        assignment: {
            kind: 'attempt-assigned',
            attempt: 'attempt-1',
            lane: 'worker-1',
            unit: unit.id,
            work: unit.work,
            reason: { kind: 'initial' }
        }
    };
}
function invalidTraces(): readonly InvalidTrace[] {
    return [
        {
            title: 'unknown assignment lane',
            entries({ assignment }) {
                return [ { ...assignment, lane: 'missing' } ];
            },
            message: 'Replay assignment has an unknown unit or lane.'
        },
        {
            title: 'unknown assignment unit',
            entries({ assignment, unit }) {
                return [ { ...assignment, unit: { ...unit.id, key: 'missing' } } ];
            },
            message: 'Replay assignment has an unknown unit or lane.'
        },
        {
            title: 'unknown split child',
            entries({ assignment, unit }) {
                return [ { ...assignment, unit: { parent: unit.id, child: 'missing' } } ];
            },
            message: 'Replay assignment has an unknown split child.'
        },
        {
            title: 'duplicate assignment work',
            entries({ assignment }) {
                return [ { ...assignment, work: [ assignment.work[0], assignment.work[0] ] } ];
            },
            message: 'Replay assignment contains duplicate or unrelated work.'
        },
        {
            title: 'unrelated assignment work',
            entries({ assignment }) {
                return [ {
                    ...assignment,
                    work: [ { ...assignment.work[0], case: { ...assignment.work[0].case, title: 'missing' } } ]
                } ];
            },
            message: 'Replay assignment contains duplicate or unrelated work.'
        },
        {
            title: 'overlapping initial assignments',
            entries({ assignment }) {
                return [ assignment, { ...assignment, attempt: 'attempt-2' } ];
            },
            message: 'Replay initial assignments overlap.'
        },
        {
            title: 'unknown recovery predecessor',
            entries({ assignment }) {
                return [ { ...assignment, reason: { kind: 'recovery', previousAttempt: 'attempt-99' } } ];
            },
            message: 'Replay assignment has an unknown or unrelated predecessor.'
        },
        {
            title: 'unsafe duplicate execution',
            entries({ assignment }) {
                return [ assignment, {
                    ...assignment,
                    attempt: 'attempt-2',
                    reason: { kind: 'hedge', primaryAttempt: 'attempt-1' }
                } ];
            },
            message: 'Replay hedge violates saved duplication constraints.'
        },
        {
            title: 'inconsistent attempt sequence',
            entries({ assignment }) {
                return [ { ...assignment, attempt: 'attempt-2' } ];
            },
            message: 'Replay attempt identities are inconsistent.'
        },
        {
            title: 'unknown split parent',
            entries({ unit }) {
                const parent = { ...unit.id, key: 'missing' };
                return [ { kind: 'unit-split', parent, children: [ { parent, child: 'left' } ] } ];
            },
            message: 'Replay split has an unknown parent.'
        },
        {
            title: 'unrelated split child',
            entries({ unit }) {
                const parent = unit.id;
                return [ {
                    kind: 'unit-split',
                    parent,
                    children: [ { parent: { ...parent, key: 'missing' }, child: 'left' } ]
                } ];
            },
            message: 'Replay split has an unrelated or duplicate child.'
        },
        {
            title: 'duplicate split children',
            entries({ unit }) {
                const parent = unit.id;
                const child = { parent, child: 'left' };
                return [ { kind: 'unit-split', parent, children: [ child, child ] } ];
            },
            message: 'Replay split has an unrelated or duplicate child.'
        },
        {
            title: 'unknown batch attempt',
            entries() {
                return [ { kind: 'batch-started', lane: 'worker-1', envelopeId: 'batch', attempts: [ 'attempt-99' ] } ];
            },
            message: 'Replay batch has incompatible or duplicate members.'
        },
        {
            title: 'duplicate batch members',
            entries({ assignment }) {
                return [ assignment, {
                    kind: 'batch-started',
                    lane: assignment.lane,
                    envelopeId: 'batch',
                    attempts: [ 'attempt-1', 'attempt-1' ]
                } ];
            },
            message: 'Replay batch has incompatible or duplicate members.'
        },
        {
            title: 'batch completion without a start',
            entries({ assignment }) {
                return [ assignment, {
                    kind: 'batch-completed',
                    lane: assignment.lane,
                    envelopeId: 'batch',
                    attempts: [ 'attempt-1' ]
                } ];
            },
            message: 'Replay batch completion has no matching batch.'
        },
        {
            title: 'unrelated hedge authority',
            entries({ assignment }) {
                return [ assignment, {
                    kind: 'hedge-conflict',
                    authoritativeAttempt: 'attempt-1',
                    conflictingAttempt: 'attempt-99'
                } ];
            },
            message: 'Replay hedge decision refers to unrelated attempts.'
        },
        {
            title: 'unknown crash lane',
            entries() {
                return [ { kind: 'worker-crashed', lane: 'missing', activeAttempt: null, workerId: null } ];
            },
            message: 'Replay crash refers to an unknown lane.'
        },
        {
            title: 'unrelated crashed attempt',
            entries() {
                return [ { kind: 'worker-crashed', lane: 'worker-1', activeAttempt: 'attempt-99', workerId: null } ];
            },
            message: 'Replay crash refers to an unrelated attempt.'
        },
        {
            title: 'unknown warm lane',
            entries({ unit }) {
                const { id } = unit;
                return [ {
                    kind: 'warm-lane-affinity-selected',
                    lane: 'missing',
                    baselineUnit: id,
                    selectedUnit: id,
                    candidateUnits: [ id ],
                    matchedWarmKeys: [ 'file' ],
                    score: 1
                } ];
            },
            message: 'Replay warm affinity refers to an unknown lane.'
        },
        {
            title: 'unknown warm candidate',
            entries({ unit }) {
                const { id } = unit;
                return [ {
                    kind: 'warm-lane-affinity-selected',
                    lane: 'worker-1',
                    baselineUnit: id,
                    selectedUnit: id,
                    candidateUnits: [ { ...id, key: 'missing' } ],
                    matchedWarmKeys: [ 'file' ],
                    score: 1
                } ];
            },
            message: 'Replay warm affinity refers to unknown work.'
        }
    ];
}
type InvalidPlacement = {
    readonly title: string;
    readonly change: (fixture: TraceFixture) => PlacementPlan;
    readonly message: string;
};
type ResourceOwner = PlacementPlan['resourceOwnership']['owners'][number];
function ownedPlacement(
    fixture: TraceFixture,
    placement: ResourceOwner['placement'],
    work: ResourceOwner['work']
): PlacementPlan {
    return {
        ...fixture.plan,
        resourceOwnership: {
            owners: [ { boundaryKey: 'retained', resourceName: 'retained', scope: 'per-run', placement, work } ]
        }
    };
}
function invalidPlacements(): readonly InvalidPlacement[] {
    return [
        {
            title: 'resource owner with unknown work',
            change(fixture) {
                const work = fixture.assignment.work[0];
                return ownedPlacement(fixture, { kind: 'infrastructure-worker', id: 'resource-owner' }, [ {
                    ...work,
                    case: { ...work.case, title: 'missing' }
                } ]);
            },
            message: 'Replay resource owner refers to unknown work.'
        },
        {
            title: 'resource owner with unknown lane',
            change(fixture) {
                return ownedPlacement(fixture, { kind: 'executor-lane', lane: 'missing' }, fixture.assignment.work);
            },
            message: 'Replay resource owner refers to an unknown lane.'
        },
        {
            title: 'resource owner with unknown unit',
            change(fixture) {
                return ownedPlacement(
                    fixture,
                    { kind: 'work-unit', unit: { ...fixture.unit.id, key: 'missing' } },
                    fixture.assignment.work
                );
            },
            message: 'Replay resource owner refers to an unknown unit.'
        },
        {
            title: 'duplicate placement lanes',
            change({ plan }) {
                return { ...plan, lanes: [ ...plan.lanes, ...plan.lanes ] };
            },
            message: 'Replay placement contains duplicate identities.'
        },
        {
            title: 'duplicate placement units',
            change({ plan }) {
                return { ...plan, units: [ ...plan.units, ...plan.units ] };
            },
            message: 'Replay placement contains duplicate identities.'
        },
        {
            title: 'duplicate placement assignments',
            change({ plan }) {
                return { ...plan, assignments: [ ...plan.assignments, ...plan.assignments ] };
            },
            message: 'Replay placement contains duplicate identities.'
        },
        {
            title: 'unknown placement lane',
            change({ plan }) {
                return {
                    ...plan,
                    assignments: plan.assignments.map(function (assignment) {
                        return { ...assignment, lane: 'missing' };
                    })
                };
            },
            message: 'Replay placement has missing or unknown assignments.'
        },
        {
            title: 'missing selected work',
            change({ plan }) {
                return { ...plan, units: [], assignments: [] };
            },
            message: 'Replay placement does not cover the recorded work.'
        }
    ];
}
export const testNode = suite('invalid retained replay decisions', [
    table({
        title: 'rejects invalid replay execution evidence',
        cases: invalidTraces(),
        caseTitle(entry) {
            return entry.title;
        },
        test(scope) {
            const entry = scope.parameters;

            const fixture = traceFixture();
            scope.assert.throws(function rejectInvalidTrace() {
                compileReplayTrace(fixture.plan, {
                    status: 'interrupted',
                    placementTrace: { entries: entry.entries(fixture) }
                });
            }, { message: entry.message });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects invalid replay placement evidence',
        cases: invalidPlacements(),
        caseTitle(entry) {
            return entry.title;
        },
        test(scope) {
            const entry = scope.parameters;

            const fixture = traceFixture();
            scope.assert.throws(function rejectInvalidPlacement() {
                validateReplayPlacement(entry.change(fixture), fixture.assignment.work);
            }, { message: entry.message });
            return scope.assert.collect();
        }
    })
]);
