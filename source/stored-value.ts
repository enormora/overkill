export type StoredValue<Value> = {
    readonly read: () => Value;
    readonly write: (value: Value) => void;
};

export function createStoredValue<Value>(initialValue: Value): StoredValue<Value> {
    let currentValue = initialValue;

    return {
        read() {
            return currentValue;
        },
        write(value) {
            currentValue = value;
        }
    };
}

export type StoredList<Entry> = StoredValue<readonly Entry[]> & {
    readonly append: (added: readonly Entry[]) => void;
};

export function createStoredList<Entry>(): StoredList<Entry> {
    let entries: Entry[] = [];
    let published: readonly Entry[] | null = null;

    return {
        append(added) {
            for (const entry of added) {
                entries.push(entry);
            }
            published = added.length === 0 ? published : null;
        },
        read() {
            published = published ?? Array.from(entries);
            return published;
        },
        write(value) {
            entries = Array.from(value);
            published = value;
        }
    };
}
