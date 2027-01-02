import path from 'node:path';
import type { Except } from 'type-fest';
import ts from 'typescript';
import { z } from 'zod';
import { createProjectChangeNotifications, type ProjectChangeNotifications } from './project-change-notifications.ts';
import {
    createProjectFileTree,
    type InstalledFiles,
    type ProjectFileTree,
    type ProjectFiles
} from './project-file-tree.ts';

export type TypeScriptProjectHost = {
    readonly root: string;
    readonly system: Readonly<ts.server.ServerHost>;
    readonly replaceProjectFiles: (files: ProjectFiles) => void;
};

const { matchFiles } = z
    .object({
        matchFiles: z.custom<(...parameters: readonly unknown[]) => string[]>(function isMatcher(value) {
            return typeof value === 'function';
        })
    })
    .parse(ts);

const watcherEvents = {
    changed: ts.FileWatcherEventKind.Changed,
    created: ts.FileWatcherEventKind.Created,
    deleted: ts.FileWatcherEventKind.Deleted
} as const;

function rejectEffect(): never {
    throw new Error('TypeScript config projects are read-only.');
}

type HostEffects = Pick<
    ts.server.ServerHost,
    'args' | 'createDirectory' | 'exit' | 'newLine' | 'useCaseSensitiveFileNames' | 'write' | 'writeFile'
>;
const readOnlyEffects: HostEffects = {
    args: [],
    newLine: '\n',
    useCaseSensitiveFileNames: true,
    createDirectory: rejectEffect,
    exit: rejectEffect,
    write: rejectEffect,
    writeFile: rejectEffect
};

type HostNotifications = Pick<
    ts.server.ServerHost,
    'clearImmediate' | 'clearTimeout' | 'setImmediate' | 'setTimeout' | 'watchDirectory' | 'watchFile'
>;
type HostFiles = Except<ts.server.ServerHost, keyof HostEffects | keyof HostNotifications>;

function createHostNotifications(
    notifications: ProjectChangeNotifications
): HostNotifications {
    return {
        watchFile(filename, listener) {
            return notifications.watchFile(filename, function notifyTypeScript(changed, change) {
                listener(changed, watcherEvents[change]);
            });
        },
        watchDirectory: notifications.watchDirectory,
        setTimeout(callback, _milliseconds, ...values: readonly unknown[]) {
            return notifications.schedule(function runTimeout() {
                Reflect.apply(callback, undefined, values);
            });
        },
        setImmediate(callback, ...values: readonly unknown[]) {
            return notifications.schedule(function runImmediate() {
                Reflect.apply(callback, undefined, values);
            });
        },
        clearTimeout: notifications.cancel,
        clearImmediate: notifications.cancel
    };
}

function createHostFiles(root: string, tree: ProjectFileTree): HostFiles {
    return {
        readFile: tree.readFile,
        realpath: tree.realpath,
        directoryExists: tree.hasDirectory,
        fileExists(filename) {
            return tree.readFile(filename) !== undefined;
        },
        getFileSize(filename) {
            return tree.readFile(filename)?.length ?? 0;
        },
        getDirectories(directory) {
            return Array.from(tree.listDirectory(directory).directories);
        },
        readDirectory(directory, ...[ extensions, excludes, includes, depth ]) {
            return matchFiles(
                directory,
                extensions,
                excludes,
                includes,
                true,
                root,
                depth,
                tree.listDirectory,
                tree.realpath
            );
        },
        resolvePath(filename) {
            return path.resolve(root, filename);
        },
        getCurrentDirectory() {
            return root;
        },
        getExecutingFilePath() {
            return ts.sys.getExecutingFilePath();
        },
        getModifiedTime() {
            return undefined;
        }
    };
}

export function createTypeScriptProjectHost(root: string, installed: InstalledFiles): TypeScriptProjectHost {
    const tree = createProjectFileTree(installed);
    const notifications = createProjectChangeNotifications();
    return {
        root,
        system: { ...readOnlyEffects, ...createHostNotifications(notifications), ...createHostFiles(root, tree) },
        replaceProjectFiles(files) {
            notifications.publish(tree.replaceProjectFiles(files), files);
        }
    };
}
