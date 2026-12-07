export type TimingWindow = {
    readonly endedAtMicroseconds: number;
    readonly startedAtMicroseconds: number;
};

type CaseExecutionWindow = {
    readonly observe: (started: number, ended: number) => void;
    readonly window: () => TimingWindow | null;
};

export function trackCaseExecutionWindow(): CaseExecutionWindow {
    let firstCaseStart = Number.POSITIVE_INFINITY;
    let lastCaseEnd = Number.NEGATIVE_INFINITY;

    return {
        observe(started: number, ended: number) {
            firstCaseStart = Math.min(firstCaseStart, started);
            lastCaseEnd = Math.max(lastCaseEnd, ended);
        },
        window(): TimingWindow | null {
            return firstCaseStart === Number.POSITIVE_INFINITY
                ? null
                : { startedAtMicroseconds: firstCaseStart, endedAtMicroseconds: lastCaseEnd };
        }
    };
}
