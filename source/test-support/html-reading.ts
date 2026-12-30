export function elementContents(html: string, name: string): readonly string[] {
    const element = new RegExp(`<${name}(?: [^>]*)?>(?<content>.*?)</${name}>`, 'gsu');
    return Array.from(html.matchAll(element), function readContent({ groups }) {
        return groups?.content ?? '';
    });
}

export function tableRows(html: string, column: string): readonly Readonly<Record<string, string>>[] {
    return elementContents(html, 'table').flatMap(function readTable(table) {
        const columns = elementContents(table, 'th');
        if (!columns.includes(column)) {
            return [];
        }
        return elementContents(table, 'tr').slice(1).map(function readRow(row) {
            const cells = elementContents(row, 'td');
            return Object.fromEntries(columns.map(function readCell(name, index) {
                return [ name, cells[index] ?? '' ];
            }));
        });
    });
}
