import { parentDirectories, type ProjectFiles } from './project-file-tree.ts';

type FileChange = 'changed' | 'created' | 'deleted';
type FileListener = (filename: string, change: FileChange) => void;
type DirectoryListener = (filename: string) => void;
type Subscription = { readonly close: () => void; };
export type ProjectChangeNotifications = {
    readonly watchFile: (filename: string, listener: FileListener) => Subscription;
    readonly watchDirectory: (directory: string, listener: DirectoryListener) => Subscription;
    readonly schedule: (callback: () => void) => number;
    readonly cancel: (id: number) => void;
    readonly publish: (previous: ProjectFiles, current: ProjectFiles) => void;
};

type ListenerRegistry<Listener> = {
    readonly add: (target: string, listener: Listener) => Subscription;
    readonly registered: (target: string) => readonly Listener[];
};

function createListenerRegistry<Listener>(): ListenerRegistry<Listener> {
    const listenersByTarget = new Map<string, Set<Listener>>();
    return {
        add(target, listener) {
            const listeners = listenersByTarget.get(target) ?? new Set<Listener>();
            listenersByTarget.set(target, listeners.add(listener));
            return {
                close() {
                    listeners.delete(listener);
                }
            };
        },
        registered(target) {
            return Array.from(listenersByTarget.get(target) ?? []);
        }
    };
}

function fileChange(before: string | undefined, after: string | undefined): FileChange | null {
    if (before === after) {
        return null;
    }
    if (before === undefined) {
        return 'created';
    }
    return after === undefined ? 'deleted' : 'changed';
}

export function createProjectChangeNotifications(): ProjectChangeNotifications {
    const fileListeners = createListenerRegistry<FileListener>();
    const directoryListeners = createListenerRegistry<DirectoryListener>();
    const callbacks = new Map<number, () => void>();
    let lastCallbackId = 0;

    function notifyFile(filename: string, change: FileChange): void {
        for (const notify of fileListeners.registered(filename)) {
            notify(filename, change);
        }
    }
    function notifyDirectories(filename: string): void {
        const listeners = parentDirectories(filename).flatMap(directoryListeners.registered);
        for (const notify of listeners) {
            notify(filename);
        }
    }
    function runCallbacks(): void {
        for (const [ id, callback ] of callbacks) {
            callbacks.delete(id);
            callback();
        }
    }

    return {
        watchFile: fileListeners.add,
        watchDirectory: directoryListeners.add,
        schedule(callback) {
            lastCallbackId += 1;
            callbacks.set(lastCallbackId, callback);
            return lastCallbackId;
        },
        cancel(id) {
            callbacks.delete(id);
        },
        publish(previous, current) {
            const filenames = new Set([ ...previous.keys(), ...current.keys() ]);
            for (const filename of filenames) {
                const change = fileChange(previous.get(filename), current.get(filename));
                if (change !== null) {
                    notifyFile(filename, change);
                }
                if (change === 'created' || change === 'deleted') {
                    notifyDirectories(filename);
                }
            }
            runCallbacks();
        }
    };
}
