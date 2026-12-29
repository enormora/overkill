export type LeakCheck = {
    readonly kind: 'observed';
} | {
    readonly kind: 'unavailable';
    readonly reason: string;
};

export type LeakDiagnostics = {
    readonly activeResources: LeakCheck;
    readonly promises: LeakCheck;
};
