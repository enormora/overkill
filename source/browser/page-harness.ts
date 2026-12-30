export type PageHarnessAddress = {
    readonly documentUrl: string;
    readonly endpointModuleUrl: string;
};

type PageHarness = {
    readonly address: PageHarnessAddress;
    readonly close: () => Promise<void>;
};

export type StartPageHarness = () => Promise<PageHarness>;
