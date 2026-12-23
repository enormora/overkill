import type { Except } from 'type-fest';
import type { NormalizedConfig } from '../config/types.ts';
import type { HistoryPolicy } from '../config/history-policy.ts';
import type { DiagnosticVolume } from '../engine/diagnostic-volume.ts';
import type { HistoryOptions } from './history-types.ts';

export type HistoryMaintenance = (options: HistoryOptions) => Promise<readonly string[]>;

type HistoryRunRelease = (committedStartedAt: string | null) => Promise<void>;

export type HistoryStorage = {
    readonly beginRun: (id: string, diagnosticVolume: DiagnosticVolume) => Promise<HistoryRunRelease>;
    readonly list: (directory: string) => Promise<readonly string[]>;
    readonly read: (filePath: string) => Promise<string | null>;
    readonly write: (filePath: string, content: string) => Promise<void>;
    readonly withLock: <T>(operation: () => Promise<T>) => Promise<T>;
};

type RunStorageScope = {
    readonly directory: string;
    readonly policy: HistoryPolicy;
    readonly run: string;
    readonly required: boolean;
};
export type RuntimeStateStore = Pick<HistoryStorage, 'read'> & {
    readonly write: (file: string, content: string, scope?: RunStorageScope) => Promise<void>;
};
export type HistoryStorageFactory = (directory: string, policy: HistoryPolicy) => HistoryStorage;

type StoreConfig = Pick<NormalizedConfig, 'runtimeStateDir' | 'storageProjectRoot'>;

export type ResolveStoredConfig = <Config extends StoreConfig>(
    cwd: string,
    config: Config,
    mode: 'read' | 'write'
) => Promise<Except<Config, 'runtimeStateDir'> & { readonly runtimeStateDir: string; }>;

export type ResolveStoredCheckout = (directory: string, root: string, config: StoreConfig) => Promise<string | null>;
