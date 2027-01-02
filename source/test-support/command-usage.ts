import {
    unavailableCommandUsage,
    type CommandUsageObservation,
    type CommandUsageReadings
} from '../bench/command-usage.ts';

export const fixtureUsage: CommandUsageReadings = unavailableCommandUsage('unit fixture');

type RecordedUsage = { readonly observation: CommandUsageObservation; readonly events: readonly unknown[]; };

export function recordUsage(): RecordedUsage {
    const events: unknown[] = [];
    return {
        events,
        observation: {
            launched() {
                events.push('launched');
            },
            exited(pid) {
                events.push({ exited: pid });
                return fixtureUsage;
            }
        }
    };
}
