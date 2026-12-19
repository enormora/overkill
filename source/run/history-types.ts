import { z } from 'zod';
import type { Except } from 'type-fest';
import type { ConfigLoadRequest } from '../config/config-loader.ts';
import type { NormalizedConfig } from '../config/types.ts';
import type { HistoryRunSummary as StoredSummary } from './compact-history-schema.ts';
import { RunResolutionError } from './run-errors.ts';
import type { HistoryInspectionQuery } from './run-inspection-types.ts';

export type HistoryOptions = {
    readonly projectRoot: string;
    readonly config: Pick<NormalizedConfig, 'history' | 'runtimeStateDir' | 'storageProjectRoot'>;
};
export type HistoryRepairResult = {
    readonly rebuiltRunCount: number;
    readonly diagnostics: readonly string[];
    readonly dataLoss: boolean;
};
export type HistoryRunSummary = Except<StoredSummary, 'replayable'> & {
    readonly replay: 'available' | 'available-interrupted' | 'pruned' | 'unavailable';
};
export type HistoryPruneResult = {
    readonly compactedRecords: number;
    readonly diagnostics: readonly string[];
    readonly kind: 'applied' | 'dry-run';
    readonly paths: readonly string[];
    readonly removedSummaries: number;
    readonly removedCases: number;
    readonly removedWorkEntries: number;
};
export type HistoryClearResult = { readonly paths: readonly string[]; readonly diagnostics: readonly string[]; };
export type HistoryPruneRequest = { readonly dryRun: boolean; };
export type HistoryClearRequest = { readonly confirmed: true; };

export type History = {
    readonly list: (scope?: HistoryScope) => Promise<readonly HistoryRunSummary[]>;
    readonly prune: (request: HistoryPruneRequest) => Promise<HistoryPruneResult>;
    readonly clear: (request: HistoryClearRequest) => Promise<HistoryClearResult>;
    readonly compact: () => Promise<HistoryRepairResult>;
};

const historyScopeSchema = z.enum([ 'checkout', 'project' ]);
export type HistoryScope = z.output<typeof historyScopeSchema>;
export type ResolvedHistoryScope =
    { readonly kind: 'checkout'; readonly checkout: string | null; } |
    { readonly kind: 'project'; };

export function parseHistoryScope(scope: unknown): HistoryScope {
    const parsed = historyScopeSchema.safeParse(scope === undefined ? 'checkout' : scope);
    if (!parsed.success) {
        throw new RunResolutionError(
            'History scope must be checkout or project.',
            { cause: parsed.error },
            'invalid-request'
        );
    }
    return parsed.data;
}

export function assertHistoryClearConfirmed(confirmed: unknown): void {
    z.literal(true).parse(confirmed);
}

type HistoryShowTarget = ConfigLoadRequest & { readonly runId: string; };
type HistoryShowQuery = HistoryShowTarget & { readonly query: HistoryInspectionQuery; };
export type HistoryShowRequest = HistoryShowQuery | HistoryShowTarget;
export type HistoryCaseRequest = ConfigLoadRequest & {
    readonly file: string;
    readonly title: string;
    readonly scope?: HistoryScope | undefined;
};
export type HistoryCommandRequest = ConfigLoadRequest & { readonly dryRun: boolean; readonly yes: boolean; };
export type HistoryListRequest = HistoryCommandRequest & { readonly scope?: HistoryScope | undefined; };
