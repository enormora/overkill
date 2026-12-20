import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import pLimit from 'p-limit';
import { defaultHistoryPolicy } from '../config/history-policy.ts';
import { completedHistoryRecord, historyTimestamp } from '../test-support/history-record-fixture.ts';
import { historyRecordSchema } from './history-record.ts';
import { withinHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import {
    claimStorageWrite,
    settleStorageWrite,
    type LedgerChange,
    assignCompletionSpace,
    createStorageLedger,
    registerCompletedEvidence,
    type StorageLedger
} from './storage-ledger.ts';
import { admitStorage, reclaimCompletedEvidence, type PressureRuntime } from './storage-pressure.ts';
import { readReclamationCandidates } from './storage-retention.ts';

const root = path.resolve('/evidence');
const policy = { ...defaultHistoryPolicy, maxRunBytes: 50, maxStoreBytes: 60 };
const old = 'old';
const artifact = path.join('runs', old, 'output.txt');
const record = path.join('runs', `${old}.json`);
const corpus = path.join('corpus', 'a'.repeat(64), 'inputs', `${'b'.repeat(64)}.json`);

function retainedLedger(limits: Readonly<typeof policy>, files: Readonly<Record<string, string>>): StorageLedger {
    let { ledger } = registerCompletedEvidence(createStorageLedger(limits), { id: old, startedAt: historyTimestamp });
    for (const [ file, content ] of Object.entries(files)) {
        const run = file === record ? null : old;
        const claim = {
            file,
            bytes: Buffer.byteLength(content),
            mutation: 'replace',
            required: false,
            temporary: null,
            run
        } as const;
        const reserved = claimStorageWrite(ledger, claim, null).ledger;
        ledger = settleStorageWrite(
            reserved,
            { claim, outcome: 'published', retainedBy: run },
            { actual: claim.bytes, temporary: null }
        )
            .ledger;
    }
    return ledger;
}

type PressureFixture = {
    readonly runtime: PressureRuntime;
    readonly evidence: ReadonlyMap<string, string>;
};

type FixtureInput = {
    readonly ledger: StorageLedger;
    readonly files: Readonly<Record<string, string>>;
    readonly clock: () => number;
    readonly canLockCorpus: boolean;
};

function transactLedger(initial: StorageLedger): PressureRuntime['transact'] {
    const ledgers = new Map([ [ root, initial ] ]);
    const exclusive = pLimit(1);
    return async function transact(directory, _policy, operation) {
        return await exclusive(async function updateLedger() {
            const ledger = ledgers.get(directory);
            if (ledger === undefined) {
                throw new Error(`Unexpected evidence directory: ${directory}`);
            }
            const result = await operation(ledger);
            ledgers.set(directory, result.ledger);
            return result.value;
        });
    };
}

type EvidenceFiles = Pick<
    PressureRuntime,
    'inspectBytes' | 'inspectIdentity' | 'observePublication' | 'publish' | 'read' | 'remove'
>;

type EvidenceFilesState = {
    readonly read: (file: string) => string | undefined;
    readonly write: (file: string, content: string) => void;
    readonly remove: (file: string) => void;
};

function modelEvidence(evidence: EvidenceFilesState): EvidenceFiles {
    const relative = path.relative.bind(null, root);
    const read: PressureRuntime['read'] = async function (target) {
        return evidence.read(relative(target)) ?? null;
    };
    const inspectBytes: PressureRuntime['inspectBytes'] = async function (target) {
        const content = await read(target);
        return content === null ? null : Buffer.byteLength(content);
    };
    const observePublication: PressureRuntime['observePublication'] = async function (directory, claim) {
        return {
            actual: await inspectBytes(path.join(directory, claim.file)),
            temporary: claim.temporary === null ? null : await inspectBytes(path.join(directory, claim.temporary))
        };
    };
    const inspectIdentity: PressureRuntime['inspectIdentity'] = async function (target) {
        return evidence.read(relative(target)) === undefined ? null : target;
    };
    return {
        read,
        inspectBytes,
        inspectIdentity,
        observePublication,
        async remove(target) {
            evidence.remove(relative(target));
        },
        async publish(target, temporary, content, staged) {
            await staged(temporary);
            evidence.write(relative(target), String(content));
        }
    };
}

const inspectPath: PressureRuntime['inspectPath'] = async function () {
    return null;
};

function modelStorage(input: FixtureInput): PressureFixture {
    const evidence = new Map(Object.entries(input.files));
    const files = modelEvidence({
        read: evidence.get.bind(evidence),
        write(file, content) {
            evidence.set(file, content);
        },
        remove(file) {
            evidence.delete(file);
        }
    });
    const transact = transactLedger(input.ledger);
    const corpusLeases = new Set<string>();
    const runtime: PressureRuntime = {
        ...files,
        inspectPath,
        transact,
        clock: input.clock,
        finishLedger: transact,
        async loadCandidates() {
            return readReclamationCandidates;
        },
        async append() {
            throw new Error('Unexpected append');
        },
        async lockCorpus(_root, file) {
            if (!input.canLockCorpus || corpusLeases.has(file)) {
                return null;
            }
            corpusLeases.add(file);
            return async function unlock() {
                corpusLeases.delete(file);
            };
        },
        recovery: {
            status: inspectPath,
            bytes: files.inspectBytes,
            identity: files.inspectIdentity,
            observe: files.observePublication,
            remove: files.remove,
            async names() {
                return [];
            },
            async read() {
                throw new Error('Unexpected legacy owner read');
            },
            exited() {
                return false;
            }
        }
    };
    return { runtime, evidence };
}

function pressure(files: Readonly<Record<string, string>>, ledger: StorageLedger): PressureFixture {
    return modelStorage({
        files,
        ledger,
        clock() {
            return 0;
        },
        canLockCorpus: true
    });
}

function reserve(bytes: number): (ledger: StorageLedger) => LedgerChange<void> {
    return function reserveCompletion(ledger: StorageLedger) {
        return assignCompletionSpace(ledger, 'new', bytes);
    };
}

export const testNode = suite('storage pressure', [
    test('reclaims a completed artifact and retries a blocked reservation', async function (scope) {
        const files = { [artifact]: 'x'.repeat(50) };
        const { runtime, evidence } = pressure(files, retainedLedger(policy, files));
        await admitStorage({ root, policy, runtime }, reserve(20));
        scope.assert.equal(evidence.has(artifact), false);
        return scope.assert.collect();
    }),
    test('reports the original store limit when retained evidence cannot help', async function (scope) {
        const ledger = { ...createStorageLedger(policy), bytes: 55 };
        const { runtime } = pressure({}, ledger);
        await scope.assert.rejects(async function admit() {
            await admitStorage({ root, policy, runtime }, reserve(20));
        }, { message: /budget exceeded for store/u });
        return scope.assert.collect();
    }),
    test('does not open a recovery budget for sealed accounting', async function (scope) {
        const { runtime } = pressure({}, { ...createStorageLedger(policy), sealed: true });
        await scope.assert.rejects(async function admit() {
            await admitStorage({ root, policy, runtime }, reserve(20));
        }, { message: /could not reconcile an abandoned write/u });
        return scope.assert.collect();
    }),
    test('leaves completed evidence intact after a per-run rejection', async function (scope) {
        const files = { [artifact]: 'x'.repeat(50) };
        const { runtime, evidence } = pressure(files, retainedLedger(policy, files));
        const [ admission ] = await Promise.allSettled([ admitStorage({ root, policy, runtime }, reserve(51)) ]);
        scope.assert.deepEqual([ admission.status, evidence.get(artifact) ], [ 'rejected', files[artifact] ]);
        return scope.assert.collect();
    }),
    test('keeps reclamation exclusive to the active maintenance budget', async function (scope) {
        const files = { [artifact]: 'x'.repeat(50) };
        const { runtime, evidence } = pressure(files, retainedLedger(policy, files));
        const [ admission ] = await withinHistoryMaintenanceBudget(100, async function maintain() {
            return await Promise.allSettled([ admitStorage({ root, policy, runtime }, reserve(20)) ]);
        }, function () {
            return 0;
        });
        scope.assert.deepEqual([ admission.status, evidence.has(artifact) ], [ 'rejected', true ]);
        return scope.assert.collect();
    }),
    test('reports the original storage error when the pressure budget expires', async function (scope) {
        const files = { [artifact]: 'x'.repeat(50) };
        let time = 0;
        const { runtime } = modelStorage({
            files,
            ledger: retainedLedger(policy, files),
            clock() {
                time += 100;
                return time;
            },
            canLockCorpus: true
        });
        await scope.assert.rejects(async function admit() {
            await admitStorage({ root, policy, runtime }, reserve(20));
        }, { message: /budget exceeded for store/u });
        return scope.assert.collect();
    }),
    table({
        title: 'reclaims local corpus evidence only with exclusive partition access',
        cases: [ { canLockCorpus: true }, { canLockCorpus: false } ],
        async test(scope) {
            const { canLockCorpus } = scope.parameters;
            const files = { [corpus]: 'x'.repeat(50) };
            const { runtime, evidence } = modelStorage({
                ledger: retainedLedger(policy, files),
                files,
                clock() {
                    return 0;
                },
                canLockCorpus
            });
            await reclaimCompletedEvidence({ root, policy, runtime });
            scope.assert.equal(evidence.has(corpus), !canLockCorpus);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'compacts completed records only when the replacement fits at peak',
        cases: [ { limit: 5200, compacted: false }, { limit: 10_000, compacted: true } ],
        async test(scope) {
            const { limit, compacted } = scope.parameters;
            const limits = { ...policy, maxStoreBytes: limit };
            const original = completedHistoryRecord(old);
            const files = { [record]: JSON.stringify(original) + ' '.repeat(1500) };
            const { runtime, evidence } = pressure(files, retainedLedger(limits, files));
            await reclaimCompletedEvidence({ root, policy: limits, runtime });
            const retained = historyRecordSchema.parse(JSON.parse(evidence.get(record) ?? 'null'));
            scope.assert.deepEqual(
                [ retained.detail, retained.status === 'completed' ? retained.result.summary : null ],
                [ compacted ? 'compact' : 'detailed', original.result.summary ]
            );
            return scope.assert.collect();
        }
    })
]);
