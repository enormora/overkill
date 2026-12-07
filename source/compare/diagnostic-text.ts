import { currentSerializationBudget } from './serialization-context.ts';

const maximumTextBytes = 65_536;

export function diagnosticTextLimit(): number {
    return Math.min(currentSerializationBudget().stringBytes, maximumTextBytes);
}

export function previewDiagnosticText(
    input: string,
    budget: number
): { readonly text: string; readonly truncated: boolean; } {
    const limit = Math.min(budget, maximumTextBytes);
    let bytes = 0;
    let offset = 0;
    const prefix: string[] = [];
    while (offset < input.length) {
        const point = input.codePointAt(offset) ?? 0;
        const width = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
        if (width > limit - bytes) {
            break;
        }
        prefix.push(String.fromCodePoint(point));
        bytes += width;
        offset += width === 4 ? 2 : 1;
    }
    const truncated = offset !== input.length;
    return { text: prefix.join(''), truncated };
}

export function boundDiagnosticText(input: string): string {
    const limit = diagnosticTextLimit();
    const preview = previewDiagnosticText(input, limit);
    return preview.truncated ? `${preview.text} [serialization omitted: string-bytes ${limit}]` : preview.text;
}
