type PublishedSnapshot<Value> = {
    readonly file: string;
    readonly content: string;
    readonly value: Value;
};

export type PublishedSnapshotCache<Value> = {
    readonly match: (file: string, content: string | null) => Value | undefined;
    readonly remember: (file: string, content: string, value: Value) => void;
};

export function cacheLastPublishedSnapshot<Value>(): PublishedSnapshotCache<Value> {
    let last: PublishedSnapshot<Value> | null = null;
    return {
        match(file, content) {
            return last?.file === file && last.content === content ? last.value : undefined;
        },
        remember(file, content, value) {
            last = { file, content, value };
        }
    };
}
