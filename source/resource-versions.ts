import { canonicalJson } from './canonical-identity.ts';
import { ambientValue } from './platform/platform.ts';

export type ComponentVersion = { readonly name: string; readonly version: string | null; };
export type ResourceVersions = {
    readonly resource: string;
    readonly components: readonly ComponentVersion[];
};
type CollectComponents = (components: readonly ComponentVersion[]) => void;

const componentCollection = ambientValue<CollectComponents>(
    Symbol.for('@overkill-dev/component-versions/v1'),
    'caller'
);

export function recordComponentVersions(components: readonly ComponentVersion[]): void {
    componentCollection.read()?.(components);
}

export async function collectComponentVersions<Value>(
    collect: CollectComponents,
    acquire: () => Promise<Value>
): Promise<Value> {
    return await componentCollection.runWith(collect, acquire);
}

export function mergeResourceVersions(entries: readonly ResourceVersions[]): readonly ResourceVersions[] {
    const merged = new Map(entries.map(function byContent(entry) {
        return [ canonicalJson(entry), entry ];
    }));
    return Array.from(merged.values());
}
