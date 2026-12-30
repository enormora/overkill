export function schemaIssueMessage(issues: readonly Record<string, unknown>[]): string {
    return JSON.stringify(issues, null, 2);
}
