export type ESLintSourceNode = Readonly<Record<string, unknown>> & {
    readonly type: string;
    readonly range: readonly [number, number];
};

function isSourceRange(value: unknown): value is readonly [number, number] {
    const rangeLength = 2;
    return Array.isArray(value) && value.length === rangeLength &&
        typeof value[0] === 'number' && typeof value[1] === 'number';
}

export function isESLintSourceNode(value: unknown): value is ESLintSourceNode {
    if (typeof value !== 'object' || value === null || typeof Reflect.get(value, 'type') !== 'string') {
        return false;
    }
    return isSourceRange(Reflect.get(value, 'range'));
}

export function requireESLintProgram(value: unknown): ESLintSourceNode {
    if (!isESLintSourceNode(value) || value.type !== 'Program') {
        throw new TypeError('Expected an ESLint program with source ranges.');
    }
    return value;
}
