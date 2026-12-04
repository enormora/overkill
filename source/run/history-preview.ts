const entryLimit = 100;
const byteLimit = 32_768;
const groupEntryLimit = 25;
const groupByteLimit = 8192;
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

function* renderPreview(
    lines: Iterable<string>,
    entries: number,
    bytes: number,
    omitted: string
): Iterable<string> {
    const remaining = { entries: entries - 1, bytes: bytes - Buffer.byteLength(omitted) - 1 };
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

export function limitHistoryPreview(lines: Iterable<string>): Iterable<string> {
    return renderPreview(lines, entryLimit, byteLimit, 'Additional evidence omitted from preview.');
}

export function previewWithDiagnosticTotals(
    header: readonly string[],
    diagnostics: Iterable<string>,
    totals: Iterable<string>,
    evidence: Iterable<string>
): readonly string[] {
    const iterator = diagnostics[Symbol.iterator]();
    function* readDiagnostics(): Iterable<string> {
        for (let next = iterator.next(); next.done !== true; next = iterator.next()) {
            yield next.value;
        }
    }

    const details = Array.from(limitHistoryPreview(readDiagnostics()));
    let next = iterator.next();
    while (next.done !== true) {
        next = iterator.next();
    }

    const groupLines = renderPreview(
        totals,
        groupEntryLimit,
        groupByteLimit,
        'Additional diagnostic groups omitted from preview.'
    );
    function* previewLines(): Iterable<string> {
        yield* header;
        yield* groupLines;
        yield* details;
        yield* evidence;
    }
    return Array.from(limitHistoryPreview(previewLines()));
}
