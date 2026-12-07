import { currentSerializationBudget } from './serialization-context.ts';

const maximumTextBytes = 65_536;
const maximumSingleByte = 0x7F;
const maximumTwoBytes = 0x7_FF;
const maximumThreeBytes = 0xFF_FF;
const twoByteWidth = 2;
const threeByteWidth = 3;
const fourByteWidth = 4;
const surrogatePairWidth = 2;

type TextPreview = { readonly text: string; readonly truncated: boolean; };
type PrefixProgress = { readonly units: number; readonly bytes: number; };

function utf8Width(point: number): number {
    if (point <= maximumSingleByte) {
        return 1;
    }
    if (point <= maximumTwoBytes) {
        return twoByteWidth;
    }
    return point <= maximumThreeBytes ? threeByteWidth : fourByteWidth;
}

function advance(point: number, progress: PrefixProgress): PrefixProgress {
    return {
        units: progress.units + (point > maximumThreeBytes ? surrogatePairWidth : 1),
        bytes: progress.bytes + utf8Width(point)
    };
}

export function diagnosticTextLimit(): number {
    return Math.min(currentSerializationBudget().stringBytes, maximumTextBytes);
}

function readPrefix(input: string, limit: number): TextPreview {
    const prefix: string[] = [];
    let progress = { units: 0, bytes: 0 };
    while (progress.units < input.length) {
        const point = input.codePointAt(progress.units) ?? 0;
        const next = advance(point, progress);
        if (next.bytes > limit) {
            break;
        }
        prefix.push(String.fromCodePoint(point));
        progress = next;
    }
    return { text: prefix.join(''), truncated: progress.units !== input.length };
}

export function previewDiagnosticText(input: string, budget: number): TextPreview {
    return readPrefix(input, Math.min(budget, maximumTextBytes));
}

export function boundDiagnosticText(input: string): string {
    const limit = diagnosticTextLimit();
    const preview = previewDiagnosticText(input, limit);
    return preview.truncated ? `${preview.text} [serialization omitted: string-bytes ${limit}]` : preview.text;
}
