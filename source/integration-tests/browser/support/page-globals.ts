type MatchingElements = { readonly length: number; };

type PageDocument = {
    readonly baseURI: string;
    readonly body: { readonly append: (child: unknown) => void; };
    readonly createElement: (name: string) => unknown;
    readonly location: { readonly assign: (url: string) => void; };
    readonly querySelectorAll: (selector: string) => MatchingElements;
};

function isPageDocument(value: unknown): value is PageDocument {
    return typeof value === 'object' && value !== null && Reflect.has(value, 'baseURI');
}

function globalDocument(): unknown {
    return Reflect.get(globalThis, 'document');
}

export function isInPage(): boolean {
    return isPageDocument(globalDocument());
}

export function pageDocument(): PageDocument {
    const candidate = globalDocument();
    if (!isPageDocument(candidate)) {
        throw new TypeError('This code runs outside a browser page.');
    }
    return candidate;
}
