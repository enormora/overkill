import { previewDiagnosticText } from '../compare/diagnostic-text.ts';
import type { SerializedPropertyKey, SerializedValue } from '../compare/serialized-value-shape.ts';

type SerializedEntry = {
    readonly key: SerializedPropertyKey;
    readonly value: SerializedValue;
};

type SerializedValueFormatter = (value: SerializedValue) => string | null;

type RecursiveSerializedValueFormatter = (value: SerializedValue) => string;

export function keyText(key: SerializedPropertyKey): string {
    return key.kind === 'symbol' ? `[${key.value}]` : key.value;
}

function formatEntry(entry: SerializedEntry, format: RecursiveSerializedValueFormatter): string {
    return `${keyText(entry.key)}: ${format(entry.value)}`;
}

function objectPrefix(value: Extract<SerializedValue, { readonly kind: 'object'; }>): string {
    return value.constructorName === 'Object' ? '' : `${value.constructorName} `;
}

function formatEntries(entries: readonly SerializedEntry[], format: RecursiveSerializedValueFormatter): string {
    if (entries.length === 0) {
        return '{}';
    }

    return `{ ${
        entries
            .map(function formatProperty(entry) {
                return formatEntry(entry, format);
            })
            .join(', ')
    } }`;
}

function formatNullishValue(value: SerializedValue): string | null {
    if (value.kind === 'undefined') {
        return 'undefined';
    }

    return value.kind === 'null' ? 'null' : null;
}

function formatScalarValue(value: SerializedValue): string | null {
    if (value.kind === 'boolean' || value.kind === 'number') {
        return String(value.value);
    }

    return value.kind === 'bigint' ? `${value.value}n` : null;
}

function formatTextValue(value: SerializedValue): string | null {
    if (value.kind === 'string') {
        const rendered = JSON.stringify(value.value);

        return value.truncation === null
            ? rendered
            : `${rendered} (truncated at ${value.truncation.budget} bytes)`;
    }

    return value.kind === 'symbol' ? value.value : null;
}

function formatFunctionValue(value: SerializedValue): string | null {
    if (value.kind !== 'function') {
        return null;
    }

    return value.name === null ? '[Function]' : `[Function ${value.name}]`;
}

function formatArrayPreview(
    value: Extract<SerializedValue, { readonly kind: 'array'; }>,
    format: RecursiveSerializedValueFormatter
): string {
    const entries = value.entries.map(function formatArrayEntry(entry) {
        return format(entry.value);
    });
    if (value.truncation !== null) {
        entries.push(`... serialization omitted (${value.truncation.reason})`);
    }
    return `[${entries.join(', ')}]`;
}

function formatMapOrSet(value: SerializedValue): string | null {
    if (value.kind !== 'map' && value.kind !== 'set') {
        return null;
    }
    const name = value.kind === 'map' ? 'Map' : 'Set';
    const marker = value.truncation === null ? '' : ` (serialization omitted: ${value.truncation.reason})`;
    return `${name}(${value.size})${marker}`;
}

function formatCollectionValue(value: SerializedValue, format: RecursiveSerializedValueFormatter): string | null {
    if (value.kind === 'array') {
        return formatArrayPreview(value, format);
    }
    if (value.kind === 'object') {
        return `${objectPrefix(value)}${formatEntries(value.entries, format)}`;
    }
    return formatMapOrSet(value);
}

function formatBuiltInValue(value: SerializedValue): string | null {
    if (value.kind === 'date') {
        return value.value === null ? 'Invalid Date' : `Date ${value.value}`;
    }

    if (value.kind === 'regexp') {
        return `/${value.source}/${value.flags}`;
    }

    return value.kind === 'error' ? `${value.name}: ${value.message}` : null;
}

function formatByteValue(value: SerializedValue): string | null {
    if (value.kind === 'array-buffer' || value.kind === 'data-view') {
        return `${value.kind}(${value.byteLength} bytes)`;
    }

    return value.kind === 'typed-array' ? `${value.constructorName}(${value.length})` : null;
}

function formatFallbackValue(value: SerializedValue): string | null {
    if (value.kind === 'circular') {
        return `[Circular ${value.reference}]`;
    }

    if (value.kind === 'opaque') {
        return `[${value.type}]`;
    }

    return value.kind === 'unavailable' ? `[Unavailable: ${value.reason}]` : null;
}

const scalarRenderers = [
    formatNullishValue,
    formatScalarValue,
    formatTextValue,
    formatFunctionValue
];

const referenceRenderers = [
    formatBuiltInValue,
    formatByteValue,
    formatFallbackValue
];

function formatWithRenderers(value: SerializedValue, renderers: readonly SerializedValueFormatter[]): string | null {
    for (const renderer of renderers) {
        const rendered = renderer(value);

        if (rendered !== null) {
            return rendered;
        }
    }

    return null;
}

export function formatSerializedValue(value: SerializedValue): string {
    const scalar = formatWithRenderers(value, scalarRenderers);

    if (scalar !== null) {
        return scalar;
    }

    const collection = formatCollectionValue(value, formatSerializedValue);

    return collection ?? formatWithRenderers(value, referenceRenderers) ??
        '[Unavailable: unsupported serialized value]';
}

function collectionLines(open: string, entries: readonly string[], close: string, truncated: boolean): string {
    const lines = truncated ? [ ...entries, '…' ] : entries;
    if (lines.length === 0) {
        return `${open}${close}`;
    }
    const body = lines.join(',\n').replaceAll(/^/gmu, '  ');
    return [ open, body, close ].join('\n');
}

export function formatMultilineSerializedValue(value: SerializedValue): string {
    if (value.kind === 'object') {
        const entries = value.entries.map(function formatProperty(entry) {
            return formatEntry(entry, formatMultilineSerializedValue);
        });
        return collectionLines(`${objectPrefix(value)}{`, entries, '}', value.truncation !== null);
    }
    if (value.kind === 'array') {
        const entries = value.entries.map(function formatItem(entry) {
            return formatMultilineSerializedValue(entry.value);
        });
        return collectionLines('[', entries, ']', value.truncation !== null);
    }

    return formatSerializedValue(value);
}

const maximumDisplayBytes = 65_536;

export function truncateDisplayText(value: string, limit: number): string {
    const preview = previewDiagnosticText(value, limit);
    return preview.truncated
        ? `${preview.text}\n... rendering truncated after ${Math.min(limit, maximumDisplayBytes)} bytes`
        : preview.text;
}
