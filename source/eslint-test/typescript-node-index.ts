import type { Node, SourceFile } from '@typescript/native/ast';

export type CompilerNodeIndex = {
    readonly getNodesAtRange: (start: number, end: number) => readonly Node[];
    readonly getNodesAtStart: (start: number) => readonly Node[];
};

function appendNode<Key>(index: Pick<Map<Key, Node[]>, 'get' | 'set'>, key: Key, node: Node): void {
    const entries = index.get(key);
    if (entries === undefined) {
        index.set(key, [ node ]);
    } else {
        entries.push(node);
    }
}

export function indexCompilerNodes(sourceFile: SourceFile): CompilerNodeIndex {
    const byRange = new Map<string, Node[]>();
    const byStart = new Map<number, Node[]>();

    function collectNode(node: Node): void {
        const start = node.getStart(sourceFile);
        appendNode(byRange, `${start}:${node.end}`, node);
        appendNode(byStart, start, node);
        node.forEachChild(collectNode);
    }

    collectNode(sourceFile);
    return {
        getNodesAtRange(start, end) {
            return byRange.get(`${start}:${end}`) ?? [];
        },
        getNodesAtStart(start) {
            return byStart.get(start) ?? [];
        }
    };
}
