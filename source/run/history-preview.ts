const entryLimit = 100;
const byteLimit = 32_768;
const hexadecimal = 16;
const escapeWidth = 2;

function escapeTerminalControls(text: string): string {
    return text.replaceAll(/\p{Cc}/gu, function escapeControl(character) {
        if (character === '\n') {
            return character;
        }
        const code = (character.codePointAt(0) ?? 0).toString(hexadecimal).padStart(escapeWidth, '0');
        return `\\x${code}`;
    });
}

export function* limitHistoryPreview(lines: Iterable<string>): Iterable<string> {
    const omitted = 'Additional evidence omitted from preview.';
    const remaining = { entries: entryLimit - 1, bytes: byteLimit - Buffer.byteLength(omitted) - 1 };
    for (const entry of lines) {
        const safeEntry = escapeTerminalControls(entry);
        remaining.entries -= 1;
        remaining.bytes -= Buffer.byteLength(safeEntry) + 1;
        if (remaining.entries < 0 || remaining.bytes < 0) {
            yield omitted;
            return;
        }
        yield safeEntry;
    }
}
