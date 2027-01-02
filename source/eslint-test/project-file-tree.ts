import path from 'node:path';

export type ProjectFiles = ReadonlyMap<string, string>;
export type InstalledFiles = {
    readonly files: ProjectFiles;
    readonly linkedDirectories: ReadonlyMap<string, string>;
};
type DirectoryListing = { readonly files: readonly string[]; readonly directories: readonly string[]; };
export type ProjectFileTree = {
    readonly readFile: (filename: string) => string | undefined;
    readonly realpath: (filename: string) => string;
    readonly hasDirectory: (directory: string) => boolean;
    readonly listDirectory: (directory: string) => DirectoryListing;
    readonly replaceProjectFiles: (files: ProjectFiles) => ProjectFiles;
};
type DirectoryIndex = ReadonlyMap<string, DirectoryListing>;

const emptyDirectory: DirectoryListing = { files: [], directories: [] };

export function parentDirectories(filename: string): readonly string[] {
    const parent = path.dirname(filename);
    return parent === filename ? [] : [ parent, ...parentDirectories(parent) ];
}

function namesByDirectory(entries: Iterable<string>): ReadonlyMap<string, readonly string[]> {
    return Map.groupBy(new Set(entries), path.dirname);
}

function baseNames(entries: readonly string[] | undefined): readonly string[] {
    return (entries ?? []).map(function baseName(entry) {
        return path.basename(entry);
    });
}

function indexDirectories(filenames: Iterable<string>, links: Iterable<string>): DirectoryIndex {
    const files = Array.from(filenames);
    const linkedDirectories = Array.from(links);
    const directories = new Set([
        ...linkedDirectories,
        ...[ ...files, ...linkedDirectories ].flatMap(parentDirectories)
    ]);
    const filesByDirectory = namesByDirectory(files);
    const childrenByDirectory = namesByDirectory(directories);
    return new Map(
        Array.from(directories, function listDirectory(directory) {
            return [ directory, {
                files: baseNames(filesByDirectory.get(directory)),
                directories: baseNames(childrenByDirectory.get(directory))
            } ];
        })
    );
}

export function createProjectFileTree(installed: InstalledFiles): ProjectFileTree {
    const { files: installedFiles, linkedDirectories } = installed;
    const installedDirectories = indexDirectories(installedFiles.keys(), linkedDirectories.keys());
    let projectFiles: ProjectFiles = new Map();
    let projectDirectories: DirectoryIndex = new Map();

    function realpath(filename: string): string {
        for (const directory of [ filename, ...parentDirectories(filename) ]) {
            const target = linkedDirectories.get(directory);
            if (target !== undefined) {
                return target + filename.slice(directory.length);
            }
        }
        return filename;
    }

    return {
        realpath,
        readFile(filename) {
            return projectFiles.get(filename) ?? installedFiles.get(realpath(filename));
        },
        hasDirectory(directory) {
            const target = realpath(directory);
            return projectDirectories.has(target) || installedDirectories.has(target);
        },
        listDirectory(directory) {
            const target = realpath(directory);
            const project = projectDirectories.get(target) ?? emptyDirectory;
            const installedListing = installedDirectories.get(target) ?? emptyDirectory;
            return {
                files: [ ...project.files, ...installedListing.files ],
                directories: Array.from(new Set([ ...project.directories, ...installedListing.directories ]))
            };
        },
        replaceProjectFiles(files) {
            const previous = projectFiles;
            projectFiles = files;
            projectDirectories = indexDirectories(files.keys(), []);
            return previous;
        }
    };
}
