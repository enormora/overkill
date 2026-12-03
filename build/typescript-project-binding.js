const projects = [];

export function parseInTypeScriptProject(project, parse) {
    projects.push(project);
    try {
        return parse();
    } finally {
        projects.pop();
    }
}

export function getNativeProjectService(cwd) {
    const current = projects.at(-1);
    if (current?.cwd !== cwd) {
        throw new Error('No matching TypeScript rule test project.');
    }
    return current;
}

export function clearNativeProjectService() {
    projects.at(-1)?.close();
}
